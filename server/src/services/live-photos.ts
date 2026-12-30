import { sql } from '../db/index.js';
import { enqueue } from '../jobs/queue.js';

/**
 * Joins the two halves of a Live Photo: the still, and the short .mov an
 * iPhone saves beside it.
 *
 * They arrive as separate files, in either order and sometimes days apart, so
 * each looks for its other half once its own metadata has been read.
 */

/** Live Photos run about three seconds. */
export const LIVE_VIDEO_MAX_MS = 5_000;
const STILL_MIMES = ['image/heic', 'image/heif', 'image/jpeg'];
/** How far apart the halves' clocks may be: one marks the start, one the shutter. */
const CLOCK_SLACK = '5 seconds';

interface Half {
  id: string;
  owner_id: string;
  type: 'image' | 'video';
  content_id: string | null;
}

/** Records an asset's content identifier, then pairs it if its other half is here. */
export async function linkLivePhoto(assetId: string, contentId: string | null): Promise<void> {
  const stillId = await sql.begin(async (tx) => {
    const [half] = await tx<Half[]>`
      UPDATE assets SET content_id = ${contentId}, live_scanned_at = now()
      WHERE id = ${assetId}
      RETURNING id, owner_id, type, content_id
    `;
    if (!half) return null;

    // Both halves are usually processed at the same moment. One at a time per
    // person, or each could look before the other is there to be found.
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`live-photo:${half.owner_id}`}))`;

    // The same photo exported twice (an edit beside its original) shares one
    // identifier, so the matching file name settles who goes with whom.
    const stem = (column: 's' | 'v') =>
      sql`lower(regexp_replace(${sql(column)}.original_filename, '\\.[^.]+$', ''))`;
    const candidates = tx`
      FROM assets s
      JOIN assets v ON v.owner_id = s.owner_id
      WHERE s.owner_id = ${half.owner_id}
        AND ${half.type === 'image' ? tx`s.id` : tx`v.id`} = ${half.id}
        AND s.type = 'image' AND v.type = 'video'
        AND s.library_id IS NOT DISTINCT FROM v.library_id
        AND (s.deleted_at IS NULL) = (v.deleted_at IS NULL)
        AND v.live_photo_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM assets taken WHERE taken.live_photo_id = s.id)
    `;

    let [pair] = half.content_id
      ? await tx<{ still: string; video: string }[]>`
          SELECT s.id AS still, v.id AS video ${candidates}
            AND s.content_id = ${half.content_id} AND v.content_id = ${half.content_id}
          ORDER BY (${stem('s')} = ${stem('v')}) DESC, s.created_at, v.created_at
          LIMIT 1
        `
      : [];

    // Some exports strip the identifier. Then the same name, the same moment
    // and a Live Photo's length have to agree. Only once both have been read:
    // before that, a missing identifier may just not have been looked for.
    if (!pair) {
      [pair] = await tx<{ still: string; video: string }[]>`
        SELECT s.id AS still, v.id AS video ${candidates}
          AND (s.content_id IS NULL OR v.content_id IS NULL)
          AND s.live_scanned_at IS NOT NULL AND v.live_scanned_at IS NOT NULL
          AND s.mime_type = ANY(${STILL_MIMES}::text[]) AND v.mime_type = 'video/quicktime'
          AND v.duration_ms BETWEEN 1 AND ${LIVE_VIDEO_MAX_MS}
          AND v.taken_at BETWEEN s.taken_at - ${CLOCK_SLACK}::interval AND s.taken_at + ${CLOCK_SLACK}::interval
          AND ${stem('s')} = ${stem('v')}
        LIMIT 1
      `;
    }
    if (!pair) return null;
    const { still, video } = pair;

    // What was done to the video while it stood alone now applies to the photo.
    // Unscanned again, so a clip that fails to be made is retried at startup.
    await tx`
      UPDATE assets SET
        motion_scanned_at = NULL,
        -- Whichever half was put away, both are.
        in_secure = in_secure OR (SELECT in_secure FROM assets WHERE id = ${video}),
        is_favorite = is_favorite OR (SELECT is_favorite FROM assets WHERE id = ${video})
      WHERE id = ${still}
    `;
    await tx`
      INSERT INTO album_assets (album_id, asset_id, added_by, added_at)
      SELECT album_id, ${still}, added_by, added_at FROM album_assets WHERE asset_id = ${video}
      ON CONFLICT (album_id, asset_id) DO NOTHING
    `;
    await tx`UPDATE albums SET cover_asset_id = ${still} WHERE cover_asset_id = ${video}`;
    // Last: from here on the video takes its lock from the still.
    await tx`UPDATE assets SET live_photo_id = ${still} WHERE id = ${video}`;
    return still;
  });

  // A key of its own: `motion-photo:` may be held by a scan of the still, and
  // `live-photo:` by the very job that called this.
  if (stillId) await enqueue('motion-photo', { assetId: stillId }, `live-clip:${stillId}`);
}
