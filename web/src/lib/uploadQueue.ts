/**
 * The upload queue, kept outside React.
 *
 * A folder drop can be tens of thousands of files. Holding each one in React
 * state meant copying the whole list on every progress tick; here the lists are
 * plain arrays and the page only ever sees a small summary.
 *
 * Files pass through two stages: hashed and checked against the server, in
 * batches, then uploaded if the server does not have them.
 */

export interface FailedUpload {
  id: number;
  file: File;
  error: string;
}

export interface UploadSummary {
  total: number;
  uploaded: number;
  /** Already in the library, so not added again. */
  duplicates: number;
  failed: FailedUpload[];
  /** What to name on the progress bar. */
  current: { name: string; progress: number; phase: 'checking' | 'uploading' | 'retrying' } | null;
  active: boolean;
}

export interface UploadQueueDeps {
  hash: (file: File) => Promise<string | null>;
  /** The checksums, out of those given, that need no upload. */
  alreadyStored: (checksums: string[]) => Promise<Set<string>>;
  upload: (
    file: File,
    onProgress: (fraction: number) => void,
    signal: AbortSignal,
  ) => Promise<{ duplicate: boolean }>;
  onChange: (summary: UploadSummary) => void;
  /** Everything added has been dealt with. */
  onSettled: () => void;
  sleep?: (ms: number) => Promise<void>;
}

interface Item {
  id: number;
  file: File;
  progress: number;
  retrying: boolean;
}

/**
 * Two at a time.
 *
 * Browsers cap concurrent connections per origin at six; leaving headroom means
 * thumbnails keep loading while an upload runs.
 */
const CONCURRENCY = 2;

/** About three minutes in all: long enough for a server update and restart. */
export const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000, 60_000];

const CHECK_BATCH = 50;
/** The server allows 600 calls a minute, so checks are grouped, not per file. */
const CHECK_INTERVAL_MS = 1_000;
/** How far checking may run ahead of uploading. */
const LOOKAHEAD = 200;
const LARGE_FILE = 32 * 1024 * 1024;
const EMIT_INTERVAL_MS = 150;

/** Worth another go: the connection, or the server having a bad moment. */
function isTemporary(error: unknown): boolean {
  const { status, code } = error as { status?: number; code?: string };
  if (code === 'network_error') return true;
  return status === 408 || status === 429 || (status !== undefined && status >= 500 && status !== 507);
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'Upload failed';

/** First in, first out, without shifting a long array for every file. */
class Fifo<T> {
  private items: T[] = [];
  private head = 0;

  get size(): number {
    return this.items.length - this.head;
  }
  push(item: T): void {
    this.items.push(item);
  }
  next(): T | undefined {
    const item = this.items[this.head];
    if (item === undefined) return undefined;
    this.head++;
    if (this.head > 1000) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
    return item;
  }
  drain(): T[] {
    const rest = this.items.slice(this.head);
    this.items = [];
    this.head = 0;
    return rest;
  }
}

export class UploadQueue {
  private unchecked = new Fifo<Item>();
  private ready = new Fifo<Item>();
  private uploading = new Set<Item>();
  private checking: Item | null = null;
  private checkerRunning = false;

  private total = 0;
  private uploaded = 0;
  private duplicates = 0;
  private failed: FailedUpload[] = [];

  private nextId = 0;
  private abort = new AbortController();
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly deps: UploadQueueDeps) {
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  get active(): boolean {
    return this.checkerRunning || this.uploading.size > 0 || this.ready.size > 0;
  }

  add(files: File[]): void {
    if (files.length === 0) return;
    // A new drop starts a new count, but failures stay until they are dealt with.
    if (!this.active) this.dropCounts();
    this.total += files.length;
    this.enqueue(files);
  }

  /** Puts everything that failed back in the queue. */
  retryFailed(): void {
    const files = this.failed.map((item) => item.file);
    this.failed = [];
    if (files.length > 0) this.enqueue(files);
  }

  /** Forgets finished work; anything still running carries on. */
  dismiss(): void {
    if (this.active) return;
    this.failed = [];
    this.dropCounts();
    this.emitNow();
  }

  /** Stops everything, for signing out: the next account must not inherit it. */
  reset(): void {
    this.abort.abort();
    this.abort = new AbortController();
    this.unchecked.drain();
    this.ready.drain();
    this.uploading.clear();
    this.checking = null;
    this.checkerRunning = false;
    this.failed = [];
    this.dropCounts();
    if (this.emitTimer) clearTimeout(this.emitTimer);
    this.emitTimer = null;
  }

  private dropCounts(): void {
    this.uploaded = 0;
    this.duplicates = 0;
    this.total = this.failed.length;
  }

  private enqueue(files: File[]): void {
    for (const file of files) {
      this.unchecked.push({ id: this.nextId++, file, progress: 0, retrying: false });
    }
    void this.runChecker();
    this.emitNow();
  }

  private async runChecker(): Promise<void> {
    if (this.checkerRunning) return;
    this.checkerRunning = true;
    const { signal } = this.abort;

    let batch: { item: Item; checksum: string }[] = [];
    let lastCheck = -Infinity;

    const flush = async (): Promise<void> => {
      if (batch.length === 0) return;
      const checked = batch;
      batch = [];
      lastCheck = Date.now();
      // If the check fails, send the files anyway: the server still recognises
      // duplicates, and the upload has its own retries.
      const stored = await this.deps
        .alreadyStored(checked.map(({ checksum }) => checksum))
        .catch(() => new Set<string>());
      if (signal.aborted) return;

      for (const { item, checksum } of checked) {
        if (stored.has(checksum)) this.duplicates++;
        else this.ready.push(item);
      }
      this.pump();
      this.emit();
    };

    while (!signal.aborted) {
      const item = this.unchecked.next();
      if (!item) {
        if (batch.length === 0) break;
        await flush();
        continue;
      }

      // A long video takes a while to hash; let the files before it go ahead.
      if (item.file.size > LARGE_FILE) {
        await flush();
        if (signal.aborted) return;
      }

      this.checking = item;
      this.emit();
      const checksum = await this.deps.hash(item.file).catch(() => null);
      if (signal.aborted) return;

      if (checksum) {
        batch.push({ item, checksum });
      } else {
        this.ready.push(item);
        this.pump();
      }
      if (batch.length >= CHECK_BATCH || Date.now() - lastCheck >= CHECK_INTERVAL_MS) await flush();
      while (!signal.aborted && this.ready.size >= LOOKAHEAD) await this.sleep(250);
    }

    if (signal.aborted) return;
    this.checking = null;
    this.checkerRunning = false;
    this.settleIfDone();
  }

  private pump(): void {
    while (this.uploading.size < CONCURRENCY) {
      const item = this.ready.next();
      if (!item) return;
      this.uploading.add(item);
      void this.send(item);
    }
  }

  private async send(item: Item): Promise<void> {
    const { signal } = this.abort;

    for (let attempt = 0; ; attempt++) {
      try {
        const result = await this.deps.upload(
          item.file,
          (fraction) => {
            item.progress = fraction;
            item.retrying = false;
            this.emit();
          },
          signal,
        );
        if (signal.aborted) return;
        if (result.duplicate) this.duplicates++;
        else this.uploaded++;
        break;
      } catch (error) {
        if (signal.aborted) return;

        const delay = RETRY_DELAYS_MS[attempt];
        if (isTemporary(error) && delay !== undefined) {
          item.progress = 0;
          item.retrying = true;
          this.emit();
          await this.sleep(delay);
          if (signal.aborted) return;
          continue;
        }

        let failures = [item];
        // Out of space: sending the rest in full only to be refused helps nobody.
        if ((error as { status?: number }).status === 507) {
          failures = failures.concat(this.ready.drain(), this.unchecked.drain());
        }
        const message = messageOf(error);
        this.failed = this.failed.concat(
          failures.map(({ id, file }) => ({ id, file, error: message })),
        );
        break;
      }
    }

    this.uploading.delete(item);
    this.pump();
    this.emit();
    this.settleIfDone();
  }

  private settleIfDone(): void {
    if (this.active) return;
    this.emitNow();
    this.deps.onSettled();
  }

  private emit(): void {
    this.emitTimer ??= setTimeout(() => this.emitNow(), EMIT_INTERVAL_MS);
  }

  private emitNow(): void {
    if (this.emitTimer) clearTimeout(this.emitTimer);
    this.emitTimer = null;

    const [sending] = this.uploading;
    this.deps.onChange({
      total: this.total,
      uploaded: this.uploaded,
      duplicates: this.duplicates,
      failed: this.failed,
      current: sending
        ? {
            name: sending.file.name,
            progress: sending.progress,
            phase: sending.retrying ? 'retrying' : 'uploading',
          }
        : this.checking
          ? { name: this.checking.file.name, progress: 0, phase: 'checking' }
          : null,
      active: this.active,
    });
  }
}
