import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type {
  Asset,
  CopiesResponse,
  DeviceAssetsResponse,
  DuplicatesResponse,
  Memory,
  Page,
  PartialUploadStart,
  PlacePoint,
  StacksResponse,
  TimelineBucket,
  UploadCheckResponse,
  UploadResult,
} from '@platen/shared';
import { sql } from '../db/index.js';
import { dateFromFilename, plausibleOrNull } from '../lib/capture-time.js';
import { badRequest, forbidden, HttpError, notFound, quotaExceeded } from '../lib/errors.js';
import { assetColumns, assetColumnsWithExif, toAssetDto, type AssetRow } from '../lib/mappers.js';
import { groupCopies } from '../lib/fingerprint.js';
import { classify } from '../lib/media-types.js';
import { queryBoolean } from '../lib/query.js';
import { attachAs, IMMUTABLE_PRIVATE, sendFile } from '../lib/send-file.js';
import { storeZip } from '../lib/zip.js';
import {
  buildStoragePath,
  commitUpload,
  discardOriginal,
  discardUpload,
  externalRootPath,
  libraryPath,
  originalPathFor,
  stageUpload,
  thumbDir,
  thumbsPath,
  type StagedUpload,
} from '../lib/storage.js';
import { auth, MEDIA_ROUTE, requireAuth } from '../middleware/auth.js';
import { getCached, previewKey, setCached, storyboardKey, thumbKey } from '../services/cache.js';
import {
  appendPartial,
  beginPartial,
  findPartial,
  finishPartial,
  receivedBytes,
} from '../services/partial-uploads.js';
import { lockedError, mayTouch, unlocksOf, type Unlocks } from '../services/locks.js';
import { enqueue } from '../jobs/queue.js';
import { config } from '../config.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Lookalikes are photos taken within this long of each other whose CLIP
 * embeddings are closer than this (cosine distance). Bursts and retakes of
 * the same shot sit well under it; two different photos of the same view
 * usually sit well over.
 */
const LOOKALIKE_WINDOW_SECONDS = 10 * 60;
const LOOKALIKE_DISTANCE = 0.06;
const MAX_LOOKALIKE_GROUPS = 500;
const MAX_COPY_GROUPS = 1000;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function encodeCursor(takenAt: Date, id: string): string {
  return Buffer.from(`${takenAt.toISOString()}|${id}`).toString('base64url');
}

function decodeCursor(cursor: string): { takenAt: Date; id: string } | null {
  try {
    const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    if (!iso || !id) return null;
    const takenAt = new Date(iso);
    if (Number.isNaN(takenAt.getTime())) return null;
    return { takenAt, id };
  } catch {
    return null;
  }
}

const filterSchema = z.object({
  albumId: z.string().uuid().optional(),
  personId: z.string().uuid().optional(),
  favorite: queryBoolean.optional(),
  archived: queryBoolean.optional(),
  trashed: queryBoolean.optional(),
  cursor: z.string().optional(),
  /**
   * Start the page at this instant instead of at the newest asset.
   *
   * Cursor paging alone can only walk backwards from the top, so reaching 2019
   * in a large library would mean loading every photo since. The scrubber needs
   * to land directly on a date.
   */
  from: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(120),
});

type Filters = z.infer<typeof filterSchema>;

/** Builds the shared WHERE clause for every timeline-ish query. */
function buildWhere(userId: string, f: Filters) {
  // A Live Photo's video is part of its still, never an item of its own.
  const parts = [sql`a.owner_id = ${userId}`, sql`a.live_photo_id IS NULL AND NOT a.is_locked`];

  parts.push(f.trashed ? sql`a.deleted_at IS NOT NULL` : sql`a.deleted_at IS NULL`);

  // Archived assets are hidden from the main timeline but reachable directly.
  if (f.archived === true) parts.push(sql`a.is_archived = true`);
  else if (!f.albumId && !f.trashed) parts.push(sql`a.is_archived = false`);

  if (f.favorite) parts.push(sql`a.is_favorite = true`);
  if (f.albumId) {
    parts.push(sql`EXISTS (SELECT 1 FROM album_assets aa WHERE aa.asset_id = a.id AND aa.album_id = ${f.albumId})`);
  }
  if (f.personId) {
    parts.push(sql`EXISTS (SELECT 1 FROM faces fc WHERE fc.asset_id = a.id AND fc.person_id = ${f.personId})`);
  }

  return parts.reduce((acc, part) => sql`${acc} AND ${part}`);
}

/**
 * Shared albums grant read access to assets the viewer does not own: to
 * everyone it is shared with, and to its owner, who sees what others added.
 */
async function assertCanSee(
  asset: { id: string; owner_id: string; in_secure: boolean; is_locked: boolean },
  userId: string,
  unlocks: Unlocks,
): Promise<void> {
  const isOwner = asset.owner_id === userId;
  if (isOwner && (!asset.is_locked || unlocks.secure)) return;
  if (asset.in_secure) throw isOwner ? lockedError('That photo is locked.') : forbidden('You do not have access to that photo.');
  const shared = await sql`
    SELECT 1 FROM album_assets aa
    JOIN albums al ON al.id = aa.album_id
    WHERE aa.asset_id = ${asset.id}
      AND (al.id = ANY(${unlocks.albumIds}::uuid[])
           ${asset.is_locked ? sql`` : sql`OR al.password_hash IS NULL`})
      AND (al.owner_id = ${userId}
           OR EXISTS (SELECT 1 FROM album_users au WHERE au.album_id = al.id AND au.user_id = ${userId}))
    LIMIT 1
  `;
  if (shared.length === 0) {
    throw isOwner ? lockedError('That photo is locked.') : forbidden('You do not have access to that photo.');
  }
}

interface MediaRow {
  id: string;
  owner_id: string;
  storage_path: string;
  mime_type: string;
  original_filename: string;
  library_root: string | null;
  taken_at: Date;
  in_secure: boolean;
  is_locked: boolean;
}

/** What takes a password to see is not left lying in a browser's cache. */
const cacheFor = (row: MediaRow, unlocks: Unlocks): string =>
  row.is_locked || unlocks.albumIds.length > 0 ? 'private, no-store' : IMMUTABLE_PRIVATE;

const originalOf = (row: MediaRow): string =>
  row.library_root
    ? originalPathFor(row.storage_path, externalRootPath(row.library_root))
    : libraryPath(row.storage_path);

/** The video of a Live Photo, by its still's id. */
async function loadLiveVideo(stillId: string): Promise<MediaRow | null> {
  const [video] = await sql<MediaRow[]>`
    SELECT a.id, a.owner_id, a.storage_path, a.mime_type, a.original_filename, a.taken_at,
           a.in_secure, a.is_locked, l.path AS library_root
    FROM assets a LEFT JOIN external_libraries l ON l.id = a.library_id
    WHERE a.live_photo_id = ${stillId}
  `;
  return video ?? null;
}

/**
 * Just enough of an asset to serve its files.
 *
 * Scrolling the grid sends a request per tile, and each one used to load the
 * whole asset with its camera details joined in only to read its owner. A
 * lookup by primary key of these few columns is a fraction of that work, on
 * the requests there are most of.
 */
async function loadMediaAsset(assetId: string, userId: string, unlocks: Unlocks): Promise<MediaRow> {
  const rows = await sql<MediaRow[]>`
    SELECT a.id, a.owner_id, a.storage_path, a.mime_type, a.original_filename, a.taken_at,
           a.in_secure, a.is_locked, l.path AS library_root
    FROM assets a
    LEFT JOIN external_libraries l ON l.id = a.library_id
    WHERE a.id = ${assetId}
  `;
  const row = rows[0];
  if (!row) throw notFound('That photo no longer exists.');
  await assertCanSee(row, userId, unlocks);
  return row;
}

async function loadOwnedAsset(assetId: string, userId: string, unlocks: Unlocks): Promise<AssetRow> {
  const rows = await sql<(AssetRow & { in_secure: boolean; is_locked: boolean })[]>`
    SELECT ${sql.unsafe(assetColumnsWithExif())}, a.in_secure, a.is_locked, l.path AS library_root
    FROM assets a
    LEFT JOIN asset_exif e ON e.asset_id = a.id
    LEFT JOIN external_libraries l ON l.id = a.library_id
    WHERE a.id = ${assetId}
  `;
  const row = rows[0];
  if (!row) throw notFound('That photo no longer exists.');
  await assertCanSee(row, userId, unlocks);
  return row;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/**
 * Lookalikes: photos taken within a few minutes of each other that look
 * nearly the same to the CLIP model search uses (bursts, retakes). Grouped,
 * with the one to keep first in each, newest group first. Needs the search
 * embeddings; `available` is false without them. With `skipUnstacked`, photos
 * the person took out of a stack are left out of every group.
 */
async function lookalikeGroups(
  userId: string,
  skipUnstacked: boolean,
): Promise<{ available: boolean; groups: Asset[][] }> {
  const [embedded] = await sql<{ present: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM asset_embeddings e JOIN assets a ON a.id = e.asset_id WHERE a.owner_id = ${userId}
    ) AS present
  `;
  if (!embedded?.present) return { available: false, groups: [] };

  const pairs = await sql<{ a: string; b: string }[]>`
    SELECT a.id AS a, b.id AS b
    FROM assets a
    JOIN assets b
      ON b.owner_id = a.owner_id
     AND b.taken_at BETWEEN a.taken_at AND a.taken_at + (${`${LOOKALIKE_WINDOW_SECONDS} seconds`})::interval
     AND (b.taken_at > a.taken_at OR b.id > a.id)
    JOIN asset_embeddings ea ON ea.asset_id = a.id
    JOIN asset_embeddings eb ON eb.asset_id = b.id
    WHERE a.owner_id = ${userId}
      AND a.deleted_at IS NULL AND b.deleted_at IS NULL
      AND a.is_archived = false AND b.is_archived = false
      AND NOT a.is_locked AND NOT b.is_locked
      AND a.type = 'image' AND b.type = 'image'
      AND (ea.embedding <=> eb.embedding) < ${LOOKALIKE_DISTANCE}
      ${
        skipUnstacked
          ? sql`AND NOT EXISTS (SELECT 1 FROM unstacked_assets u WHERE u.asset_id IN (a.id, b.id))`
          : sql``
      }
  `;

  // Pairs into groups: a burst of five is one group, not ten pairs.
  const parent = new Map<string, string>();
  const root = (id: string): string => {
    let at = id;
    while (parent.get(at) !== undefined && parent.get(at) !== at) at = parent.get(at)!;
    parent.set(id, at);
    return at;
  };
  for (const { a, b } of pairs) {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = root(a);
    const rb = root(b);
    if (ra !== rb) parent.set(rb, ra);
  }
  const members = new Map<string, string[]>();
  for (const id of parent.keys()) {
    const group = members.get(root(id)) ?? [];
    group.push(id);
    members.set(root(id), group);
  }
  if (members.size === 0) return { available: true, groups: [] };

  const rows = await sql<AssetRow[]>`
    SELECT ${sql.unsafe(assetColumnsWithExif())}
    FROM assets a
    LEFT JOIN asset_exif e ON e.asset_id = a.id
    WHERE a.owner_id = ${userId} AND a.id = ANY(${[...parent.keys()]}::uuid[])
  `;
  const byId = new Map(rows.map((row) => [row.id, toAssetDto(row)]));

  // The one to keep: a favourite, else the most pixels, else the biggest file.
  const keepFirst = (x: Asset, y: Asset) =>
    Number(y.isFavorite) - Number(x.isFavorite) ||
    (y.width ?? 0) * (y.height ?? 0) - (x.width ?? 0) * (x.height ?? 0) ||
    y.fileSize - x.fileSize ||
    Date.parse(x.takenAt) - Date.parse(y.takenAt);

  const groups = [...members.values()]
    .map((ids) => ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])).sort(keepFirst))
    .filter((group) => group.length > 1)
    .sort((x, y) => Date.parse(y[0]!.takenAt) - Date.parse(x[0]!.takenAt));
  return { available: true, groups };
}

/** What the sender says about a file. */
interface IncomingFile {
  filename: string;
  mimeType: string;
  takenAt?: string;
  deviceId?: string;
  deviceAssetId?: string;
  /** The photo this is an edited copy of. */
  editedFrom?: string;
}

async function checkQuota(userId: string, size: number): Promise<void> {
  const [row] = await sql<{ quota_bytes: string | null; used: string }[]>`
    SELECT u.quota_bytes,
           COALESCE((SELECT SUM(file_size) FROM assets WHERE owner_id = u.id AND deleted_at IS NULL), 0)::text AS used
    FROM users u WHERE u.id = ${userId}
  `;
  if (row && row.quota_bytes !== null && Number(row.used) + size > Number(row.quota_bytes)) {
    throw quotaExceeded('This upload would exceed your storage quota.');
  }
}

/** An existing copy of these bytes, restored from the trash if it was there, unless told to leave it. */
async function findCopy(userId: string, checksum: Buffer, leaveInTrash = false): Promise<AssetRow | undefined> {
  const [copy] = await sql<AssetRow[]>`
    SELECT ${sql.unsafe(assetColumnsWithExif())}
    FROM assets a
    LEFT JOIN asset_exif e ON e.asset_id = a.id
    WHERE a.owner_id = ${userId} AND a.checksum = ${checksum}
  `;
  // Undelete if it was sitting in the trash; the user clearly wants it.
  if (copy?.deleted_at && !leaveInTrash) {
    await sql`UPDATE assets SET deleted_at = NULL WHERE id = ${copy.id}`;
    copy.deleted_at = null;
  }
  return copy;
}

/** Puts a file that has fully arrived in the library, or finds the copy already there. */
export async function storeUpload(
  userId: string,
  staged: StagedUpload,
  file: IncomingFile,
  /** For a backup nobody is watching, which must not bring back what was deleted. */
  { leaveInTrash = false } = {},
): Promise<UploadResult> {
  const { filename } = file;
  const { type, mime } = classify(file.mimeType, filename);

  try {
    await checkQuota(userId, staged.size);

    const checksumBuffer = Buffer.from(staged.checksum, 'hex');

    const existingCopy = () => findCopy(userId, checksumBuffer, leaveInTrash);
    const duplicate = await existingCopy();
    if (duplicate) {
      await discardUpload(staged.tmpPath);
      return { asset: toAssetDto(duplicate), duplicate: true };
    }

    // An edited copy from the phone's editor belongs next to its original:
    // the same capture time, and (below) the camera and place that the
    // edited file no longer carries.
    const editedFrom = file.editedFrom && UUID.test(file.editedFrom) ? file.editedFrom : null;
    const [original] = editedFrom
      ? await sql<{ taken_at: Date; taken_at_offset: string | null; in_secure: boolean; is_locked: boolean }[]>`
          SELECT taken_at, taken_at_offset, in_secure, is_locked FROM assets WHERE id = ${editedFrom} AND owner_id = ${userId}
        `
      : [];

    // Provisional capture time from the client (the phone's gallery date);
    // the metadata job replaces it with EXIF DateTimeOriginal shortly after.
    // A phone with no date for a file sends 1970, which is no date at all:
    // then the date in the filename, then now.
    const takenAt =
      original?.taken_at ??
      plausibleOrNull(file.takenAt ? new Date(file.takenAt) : null) ??
      dateFromFilename(filename) ??
      new Date();

    const assetId = crypto.randomUUID();
    const storagePath = buildStoragePath(userId, assetId, takenAt, filename);

    await commitUpload(staged.tmpPath, storagePath);

    // From here the bytes sit in the library, so any failure has to take
    // them back out: an original with no row is invisible to the app and
    // never cleaned up by anything.
    let inserted: AssetRow[];
    try {
      // ON CONFLICT covers an identical upload (the web uploader and the
      // phone sending the same photo, say) that landed after the duplicate
      // check above but before this insert.
      inserted = await sql<AssetRow[]>`
        INSERT INTO assets (
          id, owner_id, checksum, type, original_filename, storage_path,
          mime_type, file_size, taken_at, taken_at_offset, device_id, device_asset_id, in_secure
        ) VALUES (
          ${assetId}, ${userId}, ${checksumBuffer}, ${type}, ${filename}, ${storagePath},
          ${mime}, ${staged.size}, ${takenAt}, ${original?.taken_at_offset ?? null},
          ${file.deviceId ?? null}, ${file.deviceAssetId ?? null}, ${original?.in_secure ?? false}
        )
        ON CONFLICT (owner_id, checksum) DO NOTHING
        RETURNING ${sql.unsafe(assetColumns())}
      `;
    } catch (err) {
      await discardOriginal(storagePath);
      throw err;
    }

    const row = inserted[0];
    if (!row) {
      await discardOriginal(storagePath);
      const winner = await existingCopy();
      if (!winner) throw badRequest('Could not record the upload. Please try again.');
      return { asset: toAssetDto(winner), duplicate: true };
    }

    // An edited copy of a locked photo is as private as the photo.
    if (original?.is_locked) {
      await sql`
        INSERT INTO album_assets (album_id, asset_id, added_by)
        SELECT aa.album_id, ${assetId}, ${userId} FROM album_assets aa JOIN albums al ON al.id = aa.album_id
        WHERE aa.asset_id = ${editedFrom} AND al.owner_id = ${userId} AND al.password_hash IS NOT NULL
        ON CONFLICT DO NOTHING
      `;
    }

    // Before the metadata job runs, which keeps these where the file has none.
    if (original) {
      await sql`
        INSERT INTO asset_exif (
          asset_id, make, model, lens, f_number, exposure_time, iso,
          focal_length, latitude, longitude, altitude
        )
        SELECT ${assetId}, make, model, lens, f_number, exposure_time, iso,
               focal_length, latitude, longitude, altitude
        FROM asset_exif WHERE asset_id = ${editedFrom}
        ON CONFLICT (asset_id) DO NOTHING
      `;
    }

    await enqueue('metadata', { assetId }, `metadata:${assetId}`);

    return { asset: toAssetDto(row), duplicate: false };
  } catch (err) {
    await discardUpload(staged.tmpPath);
    throw err;
  }
}

/** The size of each piece of a large upload. */
const CHUNK_BYTES = 16 * 1024 * 1024;

export async function assetRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  // The pieces of a large upload, handed on as they arrive.
  app.addContentTypeParser('application/octet-stream', (_request, payload, done) => done(null, payload));

  /**
   * Pre-flight dedupe. The mobile app hashes its camera roll locally and asks
   * "which of these do you already have?" before sending a single byte. This is
   * what makes a re-scan of a 40k-photo library take seconds instead of hours.
   */
  app.post('/check', async (request) => {
    const { userId } = auth(request);
    const { checksums } = z
      .object({ checksums: z.array(z.string().regex(/^[a-f0-9]{64}$/i)).max(1000) })
      .parse(request.body);

    if (checksums.length === 0) return { existing: {} } satisfies UploadCheckResponse;

    // Hex text in, decoded server-side: postgres.js serialises a JS array of
    // Buffers as a single bytea rather than a bytea[], and decoding in SQL keeps
    // the (owner_id, checksum) index usable for the lookup.
    const lowered = checksums.map((c) => c.toLowerCase());
    const rows = await sql<{ id: string; checksum: Buffer; trashed: boolean }[]>`
      SELECT id, checksum, deleted_at IS NOT NULL AS trashed FROM assets
      WHERE owner_id = ${userId}
        AND checksum IN (SELECT decode(hex, 'hex') FROM unnest(${lowered}::text[]) AS t(hex))
    `;

    const existing: Record<string, string> = {};
    const trashed: string[] = [];
    for (const row of rows) {
      const checksum = Buffer.from(row.checksum).toString('hex');
      existing[checksum] = row.id;
      if (row.trashed) trashed.push(checksum);
    }
    return { existing, trashed } satisfies UploadCheckResponse;
  });

  /**
   * Upload one file. Multipart, streamed straight to disk while hashing.
   *
   * Returns 200 with `duplicate: true` rather than an error when the checksum
   * already exists — the client treats "already backed up" as success, which
   * keeps retry logic on the phone simple.
   */
  app.post('/upload', async (request, reply) => {
    const { userId } = auth(request);

    // Passed per request because the plugin's own limit is fixed at boot,
    // and the largest-upload setting can change from the settings screen.
    const data = await request.file({ limits: { fileSize: config.MAX_UPLOAD_BYTES } });
    if (!data) throw badRequest('No file was included in the request.');

    // Client-supplied fields ride alongside the file part.
    const fields = data.fields as Record<string, { value?: unknown } | undefined>;
    const readField = (name: string): string | undefined => {
      const raw = fields[name]?.value;
      return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
    };

    const filename = data.filename || 'upload';
    classify(data.mimetype || '', filename);

    const staged = await stageUpload(data.file);
    if (data.file.truncated) {
      await discardUpload(staged.tmpPath);
      throw badRequest('The upload was cut short. Please try again.');
    }

    const result = await storeUpload(userId, staged, {
      filename,
      mimeType: data.mimetype || '',
      takenAt: readField('takenAt'),
      deviceId: readField('deviceId'),
      deviceAssetId: readField('deviceAssetId'),
      editedFrom: readField('editedFrom'),
    });
    return reply.code(result.duplicate ? 200 : 201).send(result);
  });

  /**
   * A large file in pieces (services/partial-uploads.ts): begin, or pick up
   * where the last attempt got to; send from there; then have it checked and
   * stored. Beginning one the library already has answers with that photo.
   */
  app.post('/uploads', async (request): Promise<PartialUploadStart> => {
    const { userId } = auth(request);
    const file = z
      .object({
        checksum: z.string().regex(/^[a-f0-9]{64}$/i),
        size: z.number().int().positive(),
        filename: z.string().min(1).max(500),
        mimeType: z.string().max(200).default(''),
        takenAt: z.string().max(40).optional(),
        deviceId: z.string().max(200).optional(),
        deviceAssetId: z.string().max(500).optional(),
      })
      .parse(request.body);

    // Refused now rather than after gigabytes have been sent.
    classify(file.mimeType, file.filename);
    if (file.size > config.MAX_UPLOAD_BYTES) {
      throw new HttpError(413, 'too_large', 'This file is larger than the server accepts.');
    }
    const copy = await findCopy(userId, Buffer.from(file.checksum, 'hex'));
    if (copy) return { result: { asset: toAssetDto(copy), duplicate: true } };
    await checkQuota(userId, file.size);

    const id = await beginPartial(userId, file);
    return { id, received: await receivedBytes(id), chunkSize: CHUNK_BYTES };
  });

  app.get('/uploads/:id', async (request): Promise<{ received: number }> => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await findPartial(auth(request).userId, id);
    return { received: await receivedBytes(id) };
  });

  app.put('/uploads/:id', async (request): Promise<{ received: number }> => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { offset } = z.object({ offset: z.coerce.number().int().min(0) }).parse(request.query);
    const partial = await findPartial(auth(request).userId, id);
    if (!(request.body instanceof Readable)) throw badRequest('Send the bytes as application/octet-stream.');
    const length = Number(request.headers['content-length'] ?? 0);
    return { received: await appendPartial(partial, offset, request.body, length) };
  });

  app.post('/uploads/:id/complete', async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const partial = await findPartial(userId, id);
    const result = await finishPartial(partial, (staged) =>
      storeUpload(userId, staged, {
        filename: partial.filename,
        mimeType: partial.mime_type,
        takenAt: partial.taken_at ?? undefined,
        deviceId: partial.device_id ?? undefined,
        deviceAssetId: partial.device_asset_id ?? undefined,
      }),
    );
    return reply.code(result.duplicate ? 200 : 201).send(result);
  });

  /**
   * Every device-asset id this phone has already uploaded.
   *
   * Lets a reinstalled app rebuild its local "already backed up" ledger from
   * the server instead of re-uploading an entire camera roll only to discover
   * that every single file is a duplicate.
   */
  app.get('/device/:deviceId', async (request) => {
    const { userId } = auth(request);
    const { deviceId } = z.object({ deviceId: z.string().min(1).max(200) }).parse(request.params);

    const rows = await sql<{ id: string; device_asset_id: string; file_size: string; is_locked: boolean }[]>`
      SELECT id, device_asset_id, file_size::text AS file_size, is_locked FROM assets
      WHERE owner_id = ${userId}
        AND device_id = ${deviceId}
        AND device_asset_id IS NOT NULL
        AND deleted_at IS NULL
    `;
    return {
      deviceAssetIds: rows.map((row) => row.device_asset_id),
      // Which server photo each one became, so the phone's gallery can show
      // its own copy in place of the server's instead of both.
      // The size is for "Free up space", which says how much it would free.
      assets: rows.map((row) => ({
        deviceAssetId: row.device_asset_id,
        assetId: row.id,
        fileSize: Number(row.file_size),
        // The phone must not show its own copy as if nothing were locked.
        ...(row.is_locked ? { locked: true } : {}),
      })),
    } satisfies DeviceAssetsResponse;
  });

  /** Day-bucketed counts, so the web grid can size its scrollbar without
   *  fetching every row. */
  app.get('/timeline/buckets', async (request) => {
    const { userId } = auth(request);
    const filters = filterSchema.parse(request.query);
    const where = buildWhere(userId, filters);

    const rows = await sql<{ date: string; count: number }[]>`
      SELECT to_char(a.taken_at, 'YYYY-MM-DD') AS date, COUNT(*)::int AS count
      FROM assets a
      WHERE ${where}
      GROUP BY 1
      ORDER BY 1 DESC
    `;
    return rows satisfies TimelineBucket[];
  });

  /**
   * Photos taken on this date in earlier years.
   *
   * `month` and `day` are the client's, not the server's. A NAS in UTC and a
   * phone in Chicago disagree about what day it is for six hours out of every
   * twenty-four, and the viewer is right — so whoever is asking says which date
   * they mean, and the server only falls back to its own when not told.
   *
   * Matching is on the camera's wall clock rather than the stored instant, for
   * the same reason the timeline groups that way: a photo taken at 11pm on
   * someone's birthday should resurface on that birthday, not the day after.
   */
  /**
   * Where each photo was taken, for the map: every located photo and video,
   * newest first, with no more than the map needs to place and draw it.
   */
  app.get('/places', async (request) => {
    const { userId } = auth(request);
    const rows = await sql<{ id: string; latitude: number; longitude: number; taken_at: Date; updated_at: Date }[]>`
      SELECT a.id, e.latitude, e.longitude, a.taken_at, a.updated_at
      FROM assets a
      JOIN asset_exif e ON e.asset_id = a.id
      WHERE a.owner_id = ${userId}
        AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked
        AND a.is_archived = false
        AND e.latitude IS NOT NULL
        AND e.longitude IS NOT NULL
        -- 0,0 is a camera that had no fix, not a photo taken in the Atlantic.
        AND NOT (e.latitude = 0 AND e.longitude = 0)
      ORDER BY a.taken_at DESC, a.id DESC
    `;
    return rows.map((row) => ({
      id: row.id,
      lat: row.latitude,
      lng: row.longitude,
      takenAt: row.taken_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    })) satisfies PlacePoint[];
  });

  /** Lookalikes, grouped, the one to keep first in each (see lookalikeGroups). */
  app.get('/duplicates', async (request) => {
    const { userId } = auth(request);
    const { available, groups } = await lookalikeGroups(userId, false);
    return { available, groups: groups.slice(0, MAX_LOOKALIKE_GROUPS) } satisfies DuplicatesResponse;
  });

  /**
   * Stacks: lookalikes shown in the timeline as one photo, the best of them,
   * with the rest behind it. The same groups as /duplicates, less the photos
   * the person took out of a stack.
   */
  app.get('/stacks', async (request) => {
    const { userId } = auth(request);
    const { available, groups } = await lookalikeGroups(userId, true);
    return {
      available,
      stacks: groups.map((group) => ({ cover: group[0]!.id, ids: group.map((asset) => asset.id) })),
    } satisfies StacksResponse;
  });

  /** Takes photos out of their stacks, for good: they show on their own again. */
  app.post('/stacks/unstack', async (request) => {
    const { userId } = auth(request);
    const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).parse(request.body);
    const result = await sql`
      INSERT INTO unstacked_assets (asset_id, owner_id)
      SELECT id, owner_id FROM assets WHERE owner_id = ${userId} AND id = ANY(${ids}::uuid[])
      ON CONFLICT (asset_id) DO NOTHING
    `;
    return { unstacked: result.count };
  });

  /**
   * Copies: the same picture saved in more than one file (re-saved, sent back
   * through a messaging app, exported smaller), found by the fingerprint each
   * thumbnail records (src/lib/fingerprint.ts). Byte-identical files never get
   * this far: uploads are de-duplicated by checksum. Each group starts with
   * the one to keep: a favourite, else the most pixels, else the one with its
   * camera's details, else the biggest file, else the oldest.
   */
  app.get('/copies', async (request) => {
    const { userId } = auth(request);
    const printed = await sql<
      { id: string; fingerprint: Buffer; width: number | null; height: number | null; type: 'image' | 'video'; duration_ms: number | null }[]
    >`
      SELECT id, fingerprint, width, height, type, duration_ms
      FROM assets
      WHERE owner_id = ${userId} AND deleted_at IS NULL AND live_photo_id IS NULL AND NOT is_locked AND is_archived = false AND fingerprint IS NOT NULL
    `;
    const [waiting] = await sql<{ count: number }[]>`
      SELECT COUNT(*)::int AS count FROM assets
      WHERE owner_id = ${userId} AND deleted_at IS NULL AND live_photo_id IS NULL AND NOT is_locked AND is_archived = false
        AND fingerprint IS NULL AND thumb_status <> 'failed'
    `;
    const pending = waiting?.count ?? 0;

    const found = groupCopies(
      printed.map((row) => ({
        id: row.id,
        fingerprint: row.fingerprint,
        width: row.width,
        height: row.height,
        type: row.type,
        durationMs: row.duration_ms,
      })),
    );
    if (found.length === 0) return { groups: [], pending } satisfies CopiesResponse;

    const rows = await sql<AssetRow[]>`
      SELECT ${sql.unsafe(assetColumnsWithExif())}
      FROM assets a
      LEFT JOIN asset_exif e ON e.asset_id = a.id
      WHERE a.owner_id = ${userId} AND a.id = ANY(${found.flat()}::uuid[])
    `;
    const byId = new Map(rows.map((row) => [row.id, toAssetDto(row)]));
    const hasCamera = (asset: Asset) => Number(Boolean(asset.exif?.make || asset.exif?.model));
    const keepFirst = (x: Asset, y: Asset) =>
      Number(y.isFavorite) - Number(x.isFavorite) ||
      (y.width ?? 0) * (y.height ?? 0) - (x.width ?? 0) * (x.height ?? 0) ||
      hasCamera(y) - hasCamera(x) ||
      y.fileSize - x.fileSize ||
      Date.parse(x.createdAt) - Date.parse(y.createdAt);

    const groups = found
      .map((ids) => ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])).sort(keepFirst))
      .filter((group) => group.length > 1)
      .sort((x, y) => Date.parse(y[0]!.takenAt) - Date.parse(x[0]!.takenAt))
      .slice(0, MAX_COPY_GROUPS);
    return { groups, pending } satisfies CopiesResponse;
  });

  /**
   * Before copies are deleted: what they had moves to the one kept. Its
   * albums gain it where a copy was in them (as the album's cover too, if a
   * copy was), and it becomes a favourite if any copy was one. The copies
   * themselves are deleted afterwards, by the usual delete, so the phone's
   * trash is offered too.
   */
  app.post('/copies/merge', async (request) => {
    const { userId } = auth(request);
    const { groups } = z
      .object({
        groups: z
          .array(z.object({ keep: z.string().uuid(), remove: z.array(z.string().uuid()).min(1).max(100) }))
          .min(1)
          .max(MAX_COPY_GROUPS),
      })
      .parse(request.body);

    const ids = [...new Set(groups.flatMap((group) => [group.keep, ...group.remove]))];
    const [owned] = await sql<{ count: number }[]>`
      SELECT COUNT(*)::int AS count FROM assets
      WHERE owner_id = ${userId} AND id = ANY(${ids}::uuid[]) AND NOT is_locked
    `;
    if ((owned?.count ?? 0) !== ids.length) throw notFound('Photo not found');
    if (groups.some((group) => group.remove.includes(group.keep))) throw badRequest('A photo cannot be kept and removed');

    await sql.begin(async (tx) => {
      for (const { keep, remove } of groups) {
        await tx`
          INSERT INTO album_assets (album_id, asset_id, added_by, added_at)
          SELECT album_id, ${keep}, added_by, MIN(added_at) FROM album_assets
          WHERE asset_id = ANY(${remove}::uuid[])
          GROUP BY album_id, added_by
          ON CONFLICT (album_id, asset_id) DO NOTHING
        `;
        await tx`UPDATE albums SET cover_asset_id = ${keep} WHERE cover_asset_id = ANY(${remove}::uuid[])`;
        await tx`
          UPDATE assets SET is_favorite = true
          WHERE id = ${keep} AND EXISTS (
            SELECT 1 FROM assets WHERE id = ANY(${remove}::uuid[]) AND is_favorite = true
          )
        `;
      }
    });
    return { merged: groups.length };
  });

  /** Chosen photos by id (the ones at a place on the map), newest first. */
  app.post('/lookup', async (request) => {
    const { userId } = auth(request);
    const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(2000) }).parse(request.body);
    const rows = await sql<AssetRow[]>`
      SELECT ${sql.unsafe(assetColumnsWithExif())}
      FROM assets a
      LEFT JOIN asset_exif e ON e.asset_id = a.id
      WHERE a.owner_id = ${userId} AND a.deleted_at IS NULL AND NOT a.is_locked AND a.id = ANY(${ids}::uuid[])
      ORDER BY a.taken_at DESC, a.id DESC
    `;
    return rows.map(toAssetDto);
  });

  app.get('/memories', async (request) => {
    const { userId } = auth(request);
    const query = z
      .object({
        month: z.coerce.number().int().min(1).max(12).optional(),
        day: z.coerce.number().int().min(1).max(31).optional(),
        /** Most recent years first; older ones are usually the better memory. */
        limitYears: z.coerce.number().int().min(1).max(20).default(8),
        perYear: z.coerce.number().int().min(1).max(60).default(24),
      })
      .parse(request.query);

    const now = new Date();
    const month = query.month ?? now.getMonth() + 1;
    const day = query.day ?? now.getDate();
    const thisYear = now.getFullYear();

    // The camera's wall clock: the stored instant shifted by the offset the
    // file recorded, exactly as the clients do when they group by day.
    const localTaken = sql`
      (a.taken_at AT TIME ZONE 'UTC' + COALESCE(a.taken_at_offset, '+00:00')::interval)
    `;

    const years = await sql<{ year: number; count: number }[]>`
      SELECT EXTRACT(YEAR FROM ${localTaken})::int AS year, COUNT(*)::int AS count
      FROM assets a
      WHERE a.owner_id = ${userId}
        AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked
        AND a.is_archived = false
        AND EXTRACT(MONTH FROM ${localTaken}) = ${month}
        AND EXTRACT(DAY FROM ${localTaken}) = ${day}
      GROUP BY 1
      HAVING EXTRACT(YEAR FROM ${localTaken})::int < ${thisYear}
      ORDER BY 1 DESC
      LIMIT ${query.limitYears}
    `;

    const memories: Memory[] = [];
    for (const { year, count } of years) {
      const rows = await sql<AssetRow[]>`
        SELECT ${sql.unsafe(assetColumns())}
        FROM assets a
        WHERE a.owner_id = ${userId}
          AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked
          AND a.is_archived = false
          AND EXTRACT(YEAR FROM ${localTaken}) = ${year}
          AND EXTRACT(MONTH FROM ${localTaken}) = ${month}
          AND EXTRACT(DAY FROM ${localTaken}) = ${day}
        ORDER BY a.taken_at
        LIMIT ${query.perYear}
      `;
      if (rows.length === 0) continue;

      memories.push({
        year,
        yearsAgo: thisYear - year,
        date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        assetCount: count,
        assets: rows.map(toAssetDto),
      });
    }

    return memories;
  });

  /** Cursor-paged asset list, newest first. */
  app.get('/', async (request) => {
    const { userId } = auth(request);
    const filters = filterSchema.parse(request.query);
    let where = buildWhere(userId, filters);

    if (filters.cursor) {
      const cursor = decodeCursor(filters.cursor);
      if (!cursor) throw badRequest('Invalid pagination cursor.');
      // Keyset pagination on (taken_at, id) — stable even while new photos
      // arrive mid-scroll, unlike OFFSET.
      where = sql`${where} AND (a.taken_at, a.id) < (${cursor.takenAt}, ${cursor.id})`;
    } else if (filters.from) {
      // A jump: begin at the first asset at or before this instant. The same
      // index serves it, so landing on an arbitrary date costs no more than
      // loading the top of the timeline.
      where = sql`${where} AND a.taken_at <= ${new Date(filters.from)}`;
    }

    const rows = await sql<AssetRow[]>`
      SELECT ${sql.unsafe(assetColumnsWithExif())}
      FROM assets a
      LEFT JOIN asset_exif e ON e.asset_id = a.id
      WHERE ${where}
      ORDER BY a.taken_at DESC, a.id DESC
      LIMIT ${filters.limit + 1}
    `;

    const hasMore = rows.length > filters.limit;
    const page = hasMore ? rows.slice(0, filters.limit) : rows;
    const last = page[page.length - 1];

    return {
      items: page.map(toAssetDto),
      nextCursor: hasMore && last ? encodeCursor(last.taken_at, last.id) : null,
    } satisfies Page<Asset>;
  });

  app.get('/:id', async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return toAssetDto(await loadOwnedAsset(id, userId, await unlocksOf(request)));
  });

  /**
   * Serves a derivative, preferring the cache.
   *
   * Cache-aside rather than write-through: disk stays the source of truth and
   * Redis only ever holds a copy, so a cold, evicted or missing cache is just
   * a slower path rather than a missing image. Scrolling the grid fires
   * hundreds of these, which is why it is worth caching at all.
   */
  const sendDerivative = async (
    reply: FastifyReply,
    row: { id: string; owner_id: string },
    file: 'thumb.webp' | 'preview.webp' | 'storyboard.webp',
    key: string,
    cacheControl: string,
  ): Promise<FastifyReply> => {
    const cached = await getCached(key);
    if (cached) {
      reply.header('Content-Type', 'image/webp');
      reply.header('Content-Length', cached.byteLength);
      reply.header('Cache-Control', cacheControl);
      reply.header('X-Cache', 'HIT');
      return reply.send(cached);
    }

    const path = join(thumbsPath(thumbDir(row.owner_id, row.id)), file);

    // Read once and serve from memory, so populating the cache costs no extra
    // disk read. Failures fall through to the streaming path, which also
    // produces the correct 404 when the derivative does not exist yet.
    try {
      const bytes = await readFile(path);
      void setCached(key, bytes);

      reply.header('Content-Type', 'image/webp');
      reply.header('Content-Length', bytes.byteLength);
      reply.header('Cache-Control', cacheControl);
      reply.header('X-Cache', 'MISS');
      return reply.send(bytes);
    } catch {
      return sendFile(reply, path, 'image/webp', { cacheControl });
    }
  };

  app.get('/:id/thumbnail', MEDIA_ROUTE, async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const unlocks = await unlocksOf(request);
    const row = await loadMediaAsset(id, userId, unlocks);
    return sendDerivative(reply, row, 'thumb.webp', thumbKey(row.id), cacheFor(row, unlocks));
  });

  app.get('/:id/preview', MEDIA_ROUTE, async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const unlocks = await unlocksOf(request);
    const row = await loadMediaAsset(id, userId, unlocks);
    return sendDerivative(reply, row, 'preview.webp', previewKey(row.id), cacheFor(row, unlocks));
  });

  /** A video's scrubbing previews, tiled; how they are laid out is the asset's `storyboard`. */
  app.get('/:id/storyboard', MEDIA_ROUTE, async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const unlocks = await unlocksOf(request);
    const row = await loadMediaAsset(id, userId, unlocks);
    return sendDerivative(reply, row, 'storyboard.webp', storyboardKey(row.id), cacheFor(row, unlocks));
  });

  /**
   * A motion photo's clip, copied out of the original when its thumbnail was
   * made. Not cached like the previews: players ask for ranges of it, and it
   * is fetched once per hold rather than once per tile.
   *
   * `download` gives a Live Photo's own .mov, as the iPhone wrote it.
   */
  app.get('/:id/motion', MEDIA_ROUTE, async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const query = z.object({ download: queryBoolean.optional() }).parse(request.query);
    const unlocks = await unlocksOf(request);
    const row = await loadMediaAsset(id, userId, unlocks);

    if (query.download) {
      const video = await loadLiveVideo(id);
      if (video) {
        return sendFile(reply, originalOf(video), video.mime_type, {
          rangeHeader: request.headers.range,
          downloadName: video.original_filename,
          cacheControl: cacheFor(row, unlocks),
        });
      }
    }

    return sendFile(reply, join(thumbsPath(thumbDir(row.owner_id, row.id)), 'motion.mp4'), 'video/mp4', {
      rangeHeader: request.headers.range,
      downloadName: query.download ? `${row.original_filename.replace(/\.[^.]+$/, '')}.mp4` : undefined,
      cacheControl: cacheFor(row, unlocks),
    });
  });

  app.get('/:id/original', MEDIA_ROUTE, async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const query = z
      .object({
        download: queryBoolean.optional(),
        /** With `download`: a Live Photo comes as a zip of its still and its video. */
        live: queryBoolean.optional(),
      })
      .parse(request.query);
    const unlocks = await unlocksOf(request);
    const row = await loadMediaAsset(id, userId, unlocks);
    const absolute = originalOf(row);

    const video = query.download && query.live ? await loadLiveVideo(id) : null;
    if (video) {
      const modified = row.taken_at;
      const [still, clip] = await Promise.all([readFile(absolute), readFile(originalOf(video))]).catch(() => {
        throw notFound('One of the two files of this Live Photo is missing.');
      });
      attachAs(reply, `${row.original_filename.replace(/\.[^.]+$/, '')}.zip`);
      return reply
        .type('application/zip')
        .header('Cache-Control', 'private, no-store')
        .send(
          storeZip([
            { name: row.original_filename, data: still, modified },
            { name: video.original_filename, data: clip, modified },
          ]),
        );
    }

    return sendFile(reply, absolute, row.mime_type, {
      rangeHeader: request.headers.range,
      downloadName: query.download ? row.original_filename : undefined,
      cacheControl: cacheFor(row, unlocks),
    });
  });

  app.patch('/:id', async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        isFavorite: z.boolean().optional(),
        isArchived: z.boolean().optional(),
        takenAt: z.string().datetime().optional(),
      })
      .parse(request.body);

    const rows = await sql<AssetRow[]>`
      UPDATE assets a SET
        is_favorite = COALESCE(${body.isFavorite ?? null}, a.is_favorite),
        is_archived = COALESCE(${body.isArchived ?? null}, a.is_archived),
        taken_at    = COALESCE(${body.takenAt ? new Date(body.takenAt) : null}, a.taken_at)
      WHERE a.id = ${id} AND a.owner_id = ${userId} AND ${mayTouch(await unlocksOf(request))}
      RETURNING ${sql.unsafe(assetColumns())}
    `;
    const row = rows[0];
    if (!row) throw notFound('That photo no longer exists.');
    return toAssetDto(row);
  });

  /** Soft delete by default; `?permanent=true` skips the trash entirely. */
  app.post('/delete', async (request, reply) => {
    const { userId } = auth(request);
    const { ids, permanent } = z
      .object({ ids: z.array(z.string().uuid()).min(1).max(1000), permanent: z.boolean().default(false) })
      .parse(request.body);
    const allowed = mayTouch(await unlocksOf(request));

    if (permanent) {
      const rows = await sql<
        { id: string; owner_id: string; storage_path: string; library_id: string | null }[]
      >`
        SELECT a.id, a.owner_id, a.storage_path, a.library_id FROM assets a
        WHERE (a.id = ANY(${ids}::uuid[]) OR a.live_photo_id = ANY(${ids}::uuid[])) AND a.owner_id = ${userId} AND ${allowed}
      `;
      const { deleteAssetFiles } = await import('../lib/storage.js');
      for (const row of rows) {
        // Never delete a file Platen did not write — an external original is
        // the user's own, and forgetting it is the most we may do.
        await deleteAssetFiles(row.owner_id, row.id, row.storage_path, row.library_id !== null);
      }
      await sql`DELETE FROM assets WHERE id = ANY(${rows.map((row) => row.id)}::uuid[]) AND owner_id = ${userId}`;
    } else {
      await sql`
        UPDATE assets a SET deleted_at = now()
        WHERE a.id = ANY(${ids}::uuid[]) AND a.owner_id = ${userId} AND a.deleted_at IS NULL AND ${allowed}
      `;
    }
    return reply.code(204).send();
  });

  app.post('/restore', async (request, reply) => {
    const { userId } = auth(request);
    const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(1000) }).parse(request.body);
    await sql`
      UPDATE assets a SET deleted_at = NULL
      WHERE a.id = ANY(${ids}::uuid[]) AND a.owner_id = ${userId} AND ${mayTouch(await unlocksOf(request))}
    `;
    return reply.code(204).send();
  });

  /** Re-runs derivative generation, e.g. after a failed batch. */
  app.post('/:id/regenerate', async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await loadOwnedAsset(id, userId, await unlocksOf(request));
    await sql`UPDATE assets SET thumb_status = 'pending' WHERE id = ${id}`;
    await sql`
      DELETE FROM jobs
      WHERE dedupe_key IN (${`metadata:${id}`}, ${`thumbnail:${id}`}, ${`storyboard:${id}`})
    `;
    await enqueue('metadata', { assetId: id }, `metadata:${id}`);
    return reply.code(202).send({ queued: true });
  });
}
