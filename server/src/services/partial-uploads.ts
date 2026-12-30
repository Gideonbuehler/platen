/**
 * Uploads that arrive in pieces and can stop and carry on.
 *
 * Every byte that reaches the server counts, a piece cut off halfway included:
 * the sender asks how far it got and goes on from there. The pieces also stay
 * under the 100 MB that Cloudflare and other proxies allow in one request.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { HttpError, notFound } from '../lib/errors.js';
import type { StagedUpload } from '../lib/storage.js';

const PREFIX = 'partial-';
/** Long enough to finish a holiday's videos over several evenings. */
const KEEP_DAYS = 7;
const SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;

export interface PartialUpload {
  id: string;
  checksum: Buffer;
  size: string;
  filename: string;
  mime_type: string;
  taken_at: string | null;
  device_id: string | null;
  device_asset_id: string | null;
}

export interface NewPartial {
  checksum: string;
  size: number;
  filename: string;
  mimeType: string;
  takenAt?: string;
  deviceId?: string;
  deviceAssetId?: string;
}

const pathOf = (id: string) => join(config.UPLOAD_TMP_PATH, `${PREFIX}${id}`);

/** From the disk: ENOSPC, EIO and so on. A closed connection says ECONNRESET, or has no errno at all. */
const isDiskError = (err: unknown) => (err as NodeJS.ErrnoException).syscall === 'write' || (err as NodeJS.ErrnoException).syscall === 'open';

/** The request now writing to each one. One process serves an install, so memory will do. */
const writers = new Map<string, { source: Readable; finished: Promise<void> }>();

/** Being checked and stored now. A second request for the same one must not touch its file. */
const storing = new Set<string>();

/** How many bytes have arrived. */
export async function receivedBytes(id: string): Promise<number> {
  return stat(pathOf(id)).then((s) => s.size, () => 0);
}

/** Starts one, or finds the one already begun for the same bytes. */
export async function beginPartial(userId: string, file: NewPartial): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO partial_uploads (user_id, checksum, size, filename, mime_type, taken_at, device_id, device_asset_id)
    VALUES (
      ${userId}, ${Buffer.from(file.checksum, 'hex')}, ${file.size}, ${file.filename}, ${file.mimeType},
      ${file.takenAt ?? null}, ${file.deviceId ?? null}, ${file.deviceAssetId ?? null}
    )
    ON CONFLICT (user_id, checksum) DO UPDATE SET updated_at = now()
    RETURNING id
  `;
  return row!.id;
}

export async function findPartial(userId: string, id: string): Promise<PartialUpload> {
  const [row] = await sql<PartialUpload[]>`
    SELECT id, checksum, size, filename, mime_type, taken_at, device_id, device_asset_id
    FROM partial_uploads WHERE id = ${id} AND user_id = ${userId}
  `;
  if (!row) throw notFound('That upload is no longer waiting. Start it again.');
  return row;
}

/**
 * Adds a piece at `offset`, and returns how far the file has got.
 *
 * After a dropped connection the server may still be waiting on the old
 * request when the new one arrives, so the newest writer takes over.
 */
export async function appendPartial(
  partial: PartialUpload,
  offset: number,
  source: Readable,
  /** The length the sender gave, to refuse too long a piece before reading it. */
  length = 0,
): Promise<number> {
  for (let other = writers.get(partial.id); other; other = writers.get(partial.id)) {
    other.source.destroy(new Error('Taken over by a newer request'));
    await other.finished;
  }

  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  writers.set(partial.id, { source, finished });
  try {
    const received = await receivedBytes(partial.id);
    if (offset !== received) {
      source.resume();
      throw new HttpError(409, 'wrong_offset', `The upload is at ${received} bytes, not ${offset}.`);
    }
    let room = Number(partial.size) - received;
    if (length > room) {
      source.resume();
      throw new HttpError(400, 'too_long', 'More bytes arrived than the file has.');
    }
    const guard = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        room -= chunk.length;
        if (room < 0) done(new HttpError(400, 'too_long', 'More bytes arrived than the file has.'));
        else done(null, chunk);
      },
    });
    await pipeline(source, guard, createWriteStream(pathOf(partial.id), { flags: 'a' })).catch((err: unknown) => {
      // The sender went away, which is what this is all for: not a server error.
      if (source.destroyed && !(err instanceof HttpError) && !isDiskError(err)) {
        throw new HttpError(400, 'cut_short', 'The connection closed before the whole piece arrived.');
      }
      throw err;
    });
  } finally {
    writers.delete(partial.id);
    finish();
  }
  await sql`UPDATE partial_uploads SET updated_at = now() WHERE id = ${partial.id}`;
  return receivedBytes(partial.id);
}

/**
 * Hands `store` the whole file, once it matches the checksum it was begun
 * with, and then forgets the upload. One that does not match is thrown away:
 * there is no telling which piece went wrong.
 */
export async function finishPartial<T>(
  partial: PartialUpload,
  store: (staged: StagedUpload) => Promise<T>,
): Promise<T> {
  const path = pathOf(partial.id);
  const size = Number(partial.size);
  const received = await receivedBytes(partial.id);
  if (storing.has(partial.id)) throw new HttpError(409, 'finishing', 'This upload is just being finished.');
  if (writers.has(partial.id) || received !== size) {
    throw new HttpError(409, 'incomplete', `Only ${received} of ${size} bytes have arrived.`);
  }
  storing.add(partial.id);
  try {
    const hash = createHash('sha256');
    await pipeline(createReadStream(path), hash);
    const checksum = hash.digest('hex');
    if (checksum !== partial.checksum.toString('hex')) {
      await forgetPartial(partial.id);
      throw new HttpError(422, 'checksum_mismatch', 'The file changed or was damaged on the way. Please send it again.');
    }
    const result = await store({ tmpPath: path, checksum, size });
    await forgetPartial(partial.id);
    return result;
  } finally {
    storing.delete(partial.id);
  }
}

export async function forgetPartial(id: string): Promise<void> {
  await sql`DELETE FROM partial_uploads WHERE id = ${id}`;
  await rm(pathOf(id), { force: true });
}

/** Removes uploads nobody came back for, and files whose row is gone. */
export async function sweepPartials(): Promise<void> {
  const stale = await sql<{ id: string }[]>`
    DELETE FROM partial_uploads WHERE updated_at < now() - make_interval(days => ${KEEP_DAYS}) RETURNING id
  `;
  for (const { id } of stale) await rm(pathOf(id), { force: true });

  // Listed before the rows are read: one begun in between then has its row.
  const files = (await readdir(config.UPLOAD_TMP_PATH)).filter((name) => name.startsWith(PREFIX));
  const kept = new Set((await sql<{ id: string }[]>`SELECT id FROM partial_uploads`).map(({ id }) => id));
  for (const name of files) {
    if (!kept.has(name.slice(PREFIX.length))) await rm(join(config.UPLOAD_TMP_PATH, name), { force: true });
  }
}

export function startPartialSweeper(onError: (err: unknown) => void): () => void {
  const sweep = () => void sweepPartials().catch(onError);
  sweep();
  const timer = setInterval(sweep, SWEEP_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
