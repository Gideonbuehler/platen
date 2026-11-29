import { config } from '../config.js';
import { sql } from '../db/index.js';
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

/** At startup: catch up whichever features are on. */
export async function backfillEnabledFeatures(log: (message: string) => void): Promise<void> {
  if (config.ENABLE_ML) {
    const queued = await queueMissingEmbeddings();
    if (queued > 0) log(`Queued ${queued} photo(s) for the search index.`);
  }
  if (config.ENABLE_FACES) {
    const queued = await queueUnscannedFaces();
    if (queued > 0) log(`Queued ${queued} photo(s) for face scanning.`);
  }
}
