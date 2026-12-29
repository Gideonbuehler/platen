import { config } from '../config.js';
import { sql } from '../db/index.js';
import { LIVE_VIDEO_MAX_MS } from '../services/live-photos.js';
import { MOTION_PHOTO_MIME_TYPES } from '../services/media.js';
import { nameMissingPlaces } from '../services/places.js';
import { enqueueMany } from './queue.js';

/**
 * Catch-up work for photos a feature has never seen.
 *
 * Search embeddings and face scans are queued when a photo's thumbnail is
 * made, but only if the feature was on at that moment. Turn either on later,
 * from the settings screen or the container's environment, and every photo
 * already in the library would otherwise be left out until someone pressed a
 * rescan button.
 *
 * Only photos whose previews exist are queued, since both jobs read the
 * preview; the rest get queued when their thumbnails finish. Jobs are keyed
 * per photo, so running this again — on every start, say — queues nothing
 * twice.
 */

export async function queueMissingEmbeddings(): Promise<number> {
  const missing = await sql<{ id: string }[]>`
    SELECT a.id FROM assets a
    WHERE a.deleted_at IS NULL
      AND a.thumb_status = 'ready'
      AND NOT EXISTS (SELECT 1 FROM asset_embeddings e WHERE e.asset_id = a.id)
  `;
  return enqueueMany('embedding', missing.map((row) => row.id));
}

export async function queueUnscannedFaces(): Promise<number> {
  const unscanned = await sql<{ id: string }[]>`
    SELECT id FROM assets
    WHERE deleted_at IS NULL
      AND type = 'image'
      AND thumb_status = 'ready'
      AND faces_scanned_at IS NULL
  `;
  return enqueueMany('face-detect', unscanned.map((row) => row.id));
}

/**
 * Photos stored with a placeholder capture time, from before the server knew
 * one when it saw one: a clock's zero of 1970 (or QuickTime's 1904). Reading
 * their metadata again now settles them on a real date (see handleMetadata),
 * after which they are no longer picked up here.
 */
export async function queueImplausibleDates(): Promise<number> {
  const zeros = await sql<{ id: string }[]>`
    SELECT id FROM assets WHERE deleted_at IS NULL AND taken_at < '1971-01-01T00:00:00Z'
  `;
  return enqueueMany('metadata', zeros.map((row) => row.id));
}

/** Photos with a thumbnail but no fingerprint yet, so copies of them can be found. */
export async function queueMissingFingerprints(): Promise<number> {
  const missing = await sql<{ id: string }[]>`
    SELECT id FROM assets WHERE deleted_at IS NULL AND thumb_status = 'ready' AND fingerprint IS NULL
  `;
  return enqueueMany('fingerprint', missing.map((row) => row.id));
}

/** Photos with a thumbnail but no dominant colour yet, for the phone viewer's tint. */
export async function queueMissingDominantColors(): Promise<number> {
  const missing = await sql<{ id: string }[]>`
    SELECT id FROM assets WHERE deleted_at IS NULL AND thumb_status = 'ready' AND dominant_color IS NULL
  `;
  return enqueueMany('dominant-color', missing.map((row) => row.id));
}

/** Photos with a thumbnail but no ThumbHash yet, for the apps' blurred previews. */
export async function queueMissingThumbHashes(): Promise<number> {
  const missing = await sql<{ id: string }[]>`
    SELECT id FROM assets WHERE deleted_at IS NULL AND thumb_status = 'ready' AND thumbhash IS NULL
  `;
  return enqueueMany('thumbhash', missing.map((row) => row.id));
}

/**
 * Videos with a thumbnail but no scrubbing previews yet, from before the
 * server made them. One whose storyboard failed keeps its failed job, which
 * holds its key, so it is not tried again on every start.
 */
export async function queueMissingStoryboards(): Promise<number> {
  const missing = await sql<{ id: string }[]>`
    SELECT id FROM assets
    WHERE deleted_at IS NULL
      AND type = 'video'
      AND thumb_status = 'ready'
      AND duration_ms > 0
      AND storyboard IS NULL
  `;
  return enqueueMany('storyboard', missing.map((row) => row.id));
}

/**
 * Stills of the kinds phones write that have never been looked at for a
 * motion photo's clip: everything from before the server knew to look.
 */
export async function queueUnscannedMotionPhotos(): Promise<number> {
  const unscanned = await sql<{ id: string }[]>`
    SELECT id FROM assets
    WHERE deleted_at IS NULL
      AND type = 'image'
      AND thumb_status = 'ready'
      AND motion_scanned_at IS NULL
      AND mime_type = ANY(${MOTION_PHOTO_MIME_TYPES}::text[])
  `;
  return enqueueMany('motion-photo', unscanned.map((row) => row.id));
}

/**
 * HEICs, iPhone JPEGs and short QuickTime videos never read for the identifier that
 * joins a Live Photo's two files: everything from before the server looked.
 */
export async function queueUnlinkedLivePhotos(): Promise<number> {
  const unread = await sql<{ id: string }[]>`
    SELECT a.id FROM assets a
    LEFT JOIN asset_exif e ON e.asset_id = a.id
    WHERE a.deleted_at IS NULL
      AND a.live_scanned_at IS NULL
      AND (
        a.mime_type IN ('image/heic', 'image/heif')
        OR (a.mime_type = 'image/jpeg' AND e.make ILIKE 'apple')
        OR (a.mime_type = 'video/quicktime' AND a.duration_ms BETWEEN 1 AND ${LIVE_VIDEO_MAX_MS})
      )
  `;
  return enqueueMany('live-photo', unread.map((row) => row.id));
}

/** At startup: catch up whichever features are on, and repair dates. */
export async function backfillEnabledFeatures(log: (message: string) => void): Promise<void> {
  const redated = await queueImplausibleDates();
  if (redated > 0) log(`Queued ${redated} photo(s) dated 1970 to find their real date.`);
  const unprinted = await queueMissingFingerprints();
  if (unprinted > 0) log(`Queued ${unprinted} photo(s) for copy detection.`);
  const uncoloured = await queueMissingDominantColors();
  if (uncoloured > 0) log(`Queued ${uncoloured} photo(s) to find their main colour.`);
  const unhashed = await queueMissingThumbHashes();
  if (unhashed > 0) log(`Queued ${unhashed} photo(s) for blurred previews.`);
  const unboarded = await queueMissingStoryboards();
  if (unboarded > 0) log(`Queued ${unboarded} video(s) for scrubbing previews.`);
  const unscanned = await queueUnscannedMotionPhotos();
  if (unscanned > 0) log(`Queued ${unscanned} photo(s) to look for motion-photo clips.`);
  const unlinked = await queueUnlinkedLivePhotos();
  if (unlinked > 0) log(`Queued ${unlinked} file(s) to put Live Photos back together.`);
  const placed = await nameMissingPlaces();
  if (placed > 0) log(`Found where ${placed} photo(s) were taken.`);
  if (config.ENABLE_ML) {
    const queued = await queueMissingEmbeddings();
    if (queued > 0) log(`Queued ${queued} photo(s) for the search index.`);
  }
  if (config.ENABLE_FACES) {
    const queued = await queueUnscannedFaces();
    if (queued > 0) log(`Queued ${queued} photo(s) for face scanning.`);
  }
}
