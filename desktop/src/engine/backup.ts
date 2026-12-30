import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { checksumOf, ServerError, type Client } from './client.js';
import { scanFolders, type FoundFile } from './files.js';
import type { Ledger } from './ledger.js';

export interface BackupStatus {
  state: 'idle' | 'looking' | 'uploading' | 'waiting' | 'paused' | 'signed-out' | 'stuck';
  total: number;
  done: number;
  failed: { path: string; error: string }[];
  current: { name: string; progress: number } | null;
  /** Folders that could not be read last time. */
  unreadable: string[];
  /** Why it is stuck: out of space, most likely. */
  problem: string | null;
  lastFinished: number | null;
}

export interface BackupOptions {
  ledger: Ledger;
  deviceId: string;
  deviceName: string;
  onStatus: (status: BackupStatus) => void;
  /** For tests. */
  timing?: Partial<typeof TIMING>;
}

const TIMING = {
  /** Changed more recently than this, a file may still be being written. */
  settle: 10_000,
  /** Every so often even without a sign of change: network drives give none. */
  rescan: 15 * 60_000,
  retry: 5_000,
  report: 3_000,
};
const AT_ONCE = 2;
const CHECK_BATCH = 50;
/** Before this much has been hashed, what is ready is checked and sent. */
const CHECK_BYTES = 256 * 1024 * 1024;
const ATTEMPTS = 4;

/** Keeps the folders backed up: looks through them, and sends what the server lacks. */
export class Backup {
  private folders: string[] = [];
  private client: Client | null = null;
  private paused = false;

  private running: Promise<void> | null = null;
  private again = false;
  private abort = new AbortController();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly timing: typeof TIMING;

  readonly status: BackupStatus = {
    state: 'idle',
    total: 0,
    done: 0,
    failed: [],
    current: null,
    unreadable: [],
    problem: null,
    lastFinished: null,
  };

  constructor(private readonly options: BackupOptions) {
    this.timing = { ...TIMING, ...options.timing };
  }

  /** Applies new settings, starting or stopping as they say. */
  async configure(next: { folders: string[]; client: Client | null; paused: boolean }): Promise<void> {
    this.abort.abort();
    if (this.timer) clearTimeout(this.timer);
    this.again = false;
    await this.running;
    this.abort = new AbortController();
    this.folders = next.folders;
    this.client = next.client;
    this.paused = next.paused;
    this.look();
  }

  /** Something may have changed in a folder. */
  look(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    if (this.timer) clearTimeout(this.timer);
    if (!this.client || this.paused || this.folders.length === 0) {
      const state = this.folders.length === 0 ? 'idle' : this.paused ? 'paused' : 'signed-out';
      this.show({ state, current: null, total: 0, done: 0 });
      return;
    }
    const { signal } = this.abort;
    this.running = this.run(this.client, signal)
      .catch((error: unknown) => {
        if (!signal.aborted) this.show({ state: 'stuck', current: null, problem: messageOf(error) });
      })
      .then(() => {
        this.running = null;
        if (signal.aborted) return;
        this.timer = setTimeout(() => this.look(), this.again ? this.timing.settle : this.timing.rescan);
        this.again = false;
      });
  }

  /** Resolves when it has nothing left to do for now. */
  async settled(): Promise<void> {
    await this.running;
  }

  private show(change: Partial<BackupStatus>): void {
    Object.assign(this.status, change);
    this.options.onStatus(this.status);
  }

  private async run(client: Client, signal: AbortSignal): Promise<void> {
    const { ledger } = this.options;
    this.show({ state: 'looking', total: 0, done: 0, failed: [], current: null, problem: null });
    const { files, unreadable } = await scanFolders(this.folders, () => signal.aborted);
    if (signal.aborted) return;
    this.show({ unreadable });

    const now = Date.now();
    const pending: FoundFile[] = [];
    for (const file of files) {
      if (ledger.has(file)) continue;
      // Also one dated in the future, by a camera with its clock wrong: that is not a fresh change.
      const age = now - file.modified;
      if (age >= 0 && age < this.timing.settle) this.again = true;
      else pending.push(file);
    }
    if (pending.length === 0) {
      this.show({ state: 'idle', lastFinished: now });
      return;
    }

    this.show({ state: 'uploading', total: pending.length });
    const report = this.startReporting(client);
    try {
      await this.sendAll(client, pending, signal);
      if (!signal.aborted) this.show({ state: 'idle', current: null, lastFinished: Date.now() });
    } finally {
      this.status.current = null;
      report.stop();
      await ledger.save().catch(() => {});
    }
  }

  private async sendAll(client: Client, pending: FoundFile[], signal: AbortSignal): Promise<void> {
    let batch: { file: FoundFile; checksum: string }[] = [];
    let bytes = 0;

    const flush = async () => {
      const checked = batch;
      batch = [];
      bytes = 0;
      if (checked.length === 0) return;
      const stored = await this.patiently(client, signal, () =>
        client.stored(checked.map(({ checksum }) => checksum), signal),
      );
      const missing = checked.filter(({ file, checksum }) => {
        if (!stored.has(checksum)) return true;
        this.finished(file);
        return false;
      });
      const worker = async () => {
        for (let next = missing.shift(); next && !signal.aborted; next = missing.shift()) {
          await this.sendOne(client, next.file, next.checksum, signal);
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, worker));
    };

    for (const file of pending) {
      if (signal.aborted) return;
      try {
        batch.push({ file, checksum: await checksumOf(file.path, signal) });
        bytes += file.size;
      } catch (error) {
        if (signal.aborted) return;
        this.failed(file, error);
      }
      if (batch.length >= CHECK_BATCH || bytes >= CHECK_BYTES) await flush();
    }
    if (!signal.aborted) await flush();
  }

  private async sendOne(client: Client, file: FoundFile, checksum: string, signal: AbortSignal): Promise<void> {
    try {
      // Changed since it was looked at: the next look takes it as it is then.
      const info = await stat(file.path);
      if (info.size !== file.size || Math.round(info.mtimeMs) !== file.modified) {
        this.again = true;
        this.show({ done: this.status.done + 1 });
        return;
      }
      await this.patiently(client, signal, () =>
        client.upload(
          file,
          checksum,
          (progress) => this.show({ current: { name: basename(file.path), progress } }),
          signal,
        ),
      );
      if (!signal.aborted) this.finished(file);
    } catch (error) {
      if (signal.aborted) return;
      // Out of space, or signed out: the rest would only fail the same way.
      const { status } = error as ServerError;
      if (status === 507 || status === 401) throw error;
      this.failed(file, error);
    }
  }

  /** Runs a call to the server, waiting out a lost connection for as long as it takes. */
  private async patiently<T>(client: Client, signal: AbortSignal, call: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await call();
      } catch (error) {
        if (signal.aborted || !(error instanceof ServerError)) throw error;
        if (error.unreachable && !(await client.reachable())) {
          this.show({ state: 'waiting' });
          for (let wait = this.timing.retry; ; wait = Math.min(wait * 2, 60_000)) {
            await pause(wait, signal);
            if (signal.aborted) throw error;
            if (await client.reachable()) break;
          }
          this.show({ state: 'uploading' });
          attempt = 0;
          continue;
        }
        // Too many calls in a minute is no fault of the file's.
        if (error.status === 429) attempt = 0;
        else if (attempt >= ATTEMPTS || !(error.unreachable || error.status >= 500) || error.status === 507) throw error;
        await pause(this.timing.retry * (attempt || 2), signal);
        if (signal.aborted) throw error;
      }
    }
  }

  private finished(file: FoundFile): void {
    this.options.ledger.add(file);
    this.show({ done: this.status.done + 1 });
  }

  private failed(file: FoundFile, error: unknown): void {
    this.show({ failed: [...this.status.failed, { path: file.path, error: messageOf(error) }] });
  }

  /** Lets the person's other devices follow along. */
  private startReporting(client: Client): { stop: () => void } {
    const startedAt = new Date().toISOString();
    const { deviceId, deviceName } = this.options;
    const tell = (state: 'uploading' | 'waiting' | 'done') => {
      const { total, done, failed, current } = this.status;
      void client
        .report(deviceId, {
          deviceName: deviceName.slice(0, 100),
          kind: 'desktop',
          state,
          startedAt,
          total: state === 'done' ? done + failed.length : total,
          done,
          failed: failed.length,
          album: null,
          current: current && { name: current.name.slice(0, 300), progress: current.progress },
        })
        .catch(() => {});
    };
    tell('uploading');
    const timer = setInterval(() => tell(this.status.state === 'waiting' ? 'waiting' : 'uploading'), this.timing.report);
    return {
      stop: () => {
        clearInterval(timer);
        tell('done');
      },
    };
  }
}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

function messageOf(error: unknown): string {
  const { code, message } = error as { code?: string; message?: string };
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') return 'Another program has it open, or it is locked.';
  if (code === 'ENOENT') return 'It was moved or deleted.';
  return message ?? 'Something went wrong.';
}
