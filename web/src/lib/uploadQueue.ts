/**
 * The upload queue, kept outside React.
 *
 * A folder drop can be tens of thousands of files. Holding each one in React
 * state meant copying the whole list on every progress tick; here the lists are
 * plain arrays and the page only ever sees a small summary.
 *
 * Files pass through two stages: hashed and checked against the server, in
 * batches, then uploaded if the server does not have them. Those meant for an
 * album are filed in it as they land, not at the end: a phone may stop the page
 * at any time, and what has been sent should be where it was meant to go.
 */

/** Where files go besides the library. */
export interface UploadAlbum {
  id: string;
  name: string;
}

export interface FailedUpload {
  id: number;
  file: File;
  album: UploadAlbum | null;
  error: string;
}

/** Photos that are safely in the library but could not be put in their album. */
export interface FailedFiling {
  album: UploadAlbum;
  count: number;
  error: string;
}

export interface UploadSummary {
  total: number;
  uploaded: number;
  /** Already in the library, so not added again. */
  duplicates: number;
  failed: FailedUpload[];
  unfiled: FailedFiling[];
  /** The album this is going to, when it is all going to one. */
  album: UploadAlbum | null;
  /** What to name on the progress bar. */
  current: { name: string; progress: number; phase: 'checking' | 'uploading' | 'retrying' | 'waiting' } | null;
  active: boolean;
}

export interface UploadQueueDeps {
  hash: (file: File) => Promise<string | null>;
  /** Those that need no upload, with the id each has in the library. */
  alreadyStored: (checksums: string[]) => Promise<Map<string, string>>;
  upload: (
    file: File,
    onProgress: (fraction: number) => void,
    signal: AbortSignal,
    checksum: string | null,
  ) => Promise<{ id: string; duplicate: boolean }>;
  /** Waits until the server answers again; false if it was there all along. */
  waitForServer?: (signal: AbortSignal) => Promise<boolean>;
  /** `done` with the last ones of a batch. */
  fileInAlbum: (albumId: string, assetIds: string[], batch: { id: string; done: boolean }) => Promise<unknown>;
  onChange: (summary: UploadSummary) => void;
  /** Everything added has been dealt with. */
  onSettled: () => void;
  /** Some have been put in this album. */
  onFiled: (albumId: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

interface Item {
  id: number;
  file: File;
  album: UploadAlbum | null;
  checksum: string | null;
  progress: number;
  /** What it is doing instead of uploading. */
  held: 'retrying' | 'waiting' | null;
}

/** What is waiting to be put in one album. */
interface Filing {
  album: UploadAlbum;
  batch: string;
  ids: string[];
  running: boolean;
  error: string | null;
}

/** Not `crypto.randomUUID`, which browsers keep from pages served over plain http. */
function uuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

/** At most this many in one call; the server takes 5,000. */
const FILE_BATCH = 1_000;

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

/** The server is not there at all: a lost connection, or a proxy saying so. */
function isUnreachable(error: unknown): boolean {
  const { status, code } = error as { status?: number; code?: string };
  return code === 'network_error' || status === 502 || status === 503 || status === 504;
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
  private filings = new Map<string, Filing>();
  /** Every album this run has files for; null stands for the library alone. */
  private albums = new Map<string | null, UploadAlbum | null>();

  private nextId = 0;
  private abort = new AbortController();
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly deps: UploadQueueDeps) {
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  get active(): boolean {
    return this.transferring || [...this.filings.values()].some((filing) => filing.running);
  }

  private get transferring(): boolean {
    return this.checkerRunning || this.uploading.size > 0 || this.ready.size > 0;
  }

  add(files: File[], album: UploadAlbum | null = null): void {
    if (files.length === 0) return;
    // A new drop starts a new count, but failures stay until they are dealt with.
    if (!this.active) this.dropCounts();
    this.total += files.length;
    this.albums.set(album?.id ?? null, album);
    const stuck = album && this.filings.get(album.id);
    if (stuck) stuck.error = null;
    this.enqueue(files.map((file) => ({ file, album })));
  }

  /** Puts everything that failed back in the queue. */
  retryFailed(): void {
    const again = this.failed;
    this.failed = [];
    for (const filing of this.filings.values()) filing.error = null;
    if (again.length > 0) this.enqueue(again);
    else this.settleIfDone();
  }

  /** Forgets finished work; anything still running carries on. */
  dismiss(): void {
    if (this.active) return;
    this.failed = [];
    this.filings.clear();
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
    this.filings.clear();
    this.dropCounts();
    if (this.emitTimer) clearTimeout(this.emitTimer);
    this.emitTimer = null;
  }

  private dropCounts(): void {
    this.uploaded = 0;
    this.duplicates = 0;
    this.total = this.failed.length;
    this.albums.clear();
    for (const { album } of this.failed) this.albums.set(album?.id ?? null, album);
  }

  private enqueue(files: { file: File; album: UploadAlbum | null }[]): void {
    for (const { file, album } of files) {
      this.unchecked.push({ id: this.nextId++, file, album, checksum: null, progress: 0, held: null });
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
        .catch(() => new Map<string, string>());
      if (signal.aborted) return;

      for (const { item, checksum } of checked) {
        const id = stored.get(checksum);
        if (id === undefined) {
          this.ready.push(item);
          continue;
        }
        this.duplicates++;
        this.hold(item, id);
      }
      this.fileWaiting();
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

      item.checksum = checksum;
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
    /** The furthest it had got when an attempt failed. */
    let furthest = 0;

    for (let attempt = 0; ; attempt++) {
      try {
        const result = await this.deps.upload(
          item.file,
          (fraction) => {
            item.progress = fraction;
            item.held = null;
            this.emit();
          },
          signal,
          item.checksum,
        );
        if (signal.aborted) return;
        if (result.duplicate) this.duplicates++;
        else this.uploaded++;
        this.hold(item, result.id);
        this.fileWaiting();
        break;
      } catch (error) {
        if (signal.aborted) return;

        // A long video over a poor connection may need many goes. As long as
        // each gets further than the last, it is not failing.
        if (item.progress > furthest) {
          furthest = item.progress;
          attempt = 0;
        }
        if (await this.serverWasAway(error, item, signal)) {
          attempt = -1;
          continue;
        }
        if (signal.aborted) return;

        const delay = RETRY_DELAYS_MS[attempt];
        if (isTemporary(error) && delay !== undefined) {
          item.progress = 0;
          item.held = 'retrying';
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
          failures.map(({ id, file, album }) => ({ id, file, album, error: message })),
        );
        break;
      }
    }

    this.uploading.delete(item);
    this.pump();
    this.emit();
    this.settleIfDone();
  }

  /**
   * With no connection there is nothing to give up on: however long it takes,
   * the upload waits, rather than failing one file after another.
   */
  private async serverWasAway(error: unknown, item: Item | null, signal: AbortSignal): Promise<boolean> {
    if (!this.deps.waitForServer || !isUnreachable(error)) return false;
    if (item) item.held = 'waiting';
    this.emit();
    const waited = await this.deps.waitForServer(signal).catch(() => false);
    if (item) item.held = null;
    return waited && !signal.aborted;
  }

  /** Notes that this one is in the library, and still to go in its album. */
  private hold(item: Item, assetId: string): void {
    if (!item.album) return;
    let filing = this.filings.get(item.album.id);
    if (!filing) {
      filing = { album: item.album, batch: uuid(), ids: [], running: false, error: null };
      this.filings.set(item.album.id, filing);
    }
    filing.ids.push(assetId);
  }

  private fileWaiting(): void {
    for (const filing of this.filings.values()) void this.file(filing);
  }

  /**
   * Puts what has landed in its album. While more is on its way the last one is
   * held back, so that there is always one left to close the batch with.
   */
  private async file(filing: Filing): Promise<void> {
    if (filing.running || filing.error) return;
    const { signal } = this.abort;
    filing.running = true;
    this.emit();

    for (let attempt = 0; ; ) {
      const done = !this.transferring && filing.ids.length <= FILE_BATCH;
      const ids = filing.ids.slice(0, Math.min(FILE_BATCH, filing.ids.length - (done ? 0 : 1)));
      if (ids.length === 0) break;
      try {
        await this.deps.fileInAlbum(filing.album.id, ids, { id: filing.batch, done });
        if (signal.aborted) return;
        filing.ids.splice(0, ids.length);
        attempt = 0;
        this.deps.onFiled(filing.album.id);
        if (done && filing.ids.length === 0) {
          this.filings.delete(filing.album.id);
          break;
        }
      } catch (error) {
        if (signal.aborted) return;
        if (await this.serverWasAway(error, null, signal)) {
          attempt = 0;
          continue;
        }
        if (signal.aborted) return;
        const delay = RETRY_DELAYS_MS[attempt++];
        if (!isTemporary(error) || delay === undefined) {
          filing.error = messageOf(error);
          break;
        }
        await this.sleep(delay);
        if (signal.aborted) return;
      }
    }
    filing.running = false;
    this.settleIfDone();
  }

  private settleIfDone(): void {
    if (this.transferring) return;
    this.fileWaiting();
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
    const [album] = this.albums.size === 1 ? this.albums.values() : [];
    this.deps.onChange({
      total: this.total,
      uploaded: this.uploaded,
      duplicates: this.duplicates,
      failed: this.failed,
      unfiled: [...this.filings.values()].flatMap(({ album, ids, error }) =>
        error ? [{ album, count: ids.length, error }] : [],
      ),
      album: album ?? null,
      current: sending
        ? {
            name: sending.file.name,
            progress: sending.progress,
            phase: sending.held ?? 'uploading',
          }
        : this.checking
          ? { name: this.checking.file.name, progress: 0, phase: 'checking' }
          : null,
      active: this.active,
    });
  }
}
