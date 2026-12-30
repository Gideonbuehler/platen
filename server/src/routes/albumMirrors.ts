import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AlbumMirrorResult } from '@platen/shared';
import { sql } from '../db/index.js';
import { auth, requireAuth } from '../middleware/auth.js';
import { addedText, notifyAlbum } from '../services/notify.js';
import { loadAccessibleAlbum, toAlbumDto } from './albums.js';

/**
 * Albums that mirror the albums on someone's phone.
 *
 * The app sends each phone album as it is now (its name and the Platen photos
 * of what is in it), and the server brings the mirrored album in step. Kept
 * on the server so it is one transaction, and so the rules that protect what
 * people did in Platen hold whatever the app sends:
 *
 *  - The mirror only takes out photos it put in (album_assets.via_mirror).
 *    Photos added by hand, or by people it is shared with, stay.
 *  - A rename on the phone renames the album, unless it was renamed in Platen.
 *  - An album made by hand with the same name becomes the mirror, rather than
 *    getting a twin, but only while it is private: one other people can see is
 *    left alone, as nobody chose to show them the phone album's photos.
 *  - A phone album that is gone deletes its mirror only if nobody else has a
 *    stake in it (shared, invited, linked, commented, photos added by hand);
 *    otherwise the album stays as an ordinary one.
 *  - Mirrored albums start private, like any new album.
 *  - People it is shared with hear about a photo the first time it goes in,
 *    not when it has only been away (album_past_assets).
 */

interface MirrorRow {
  id: string;
  name: string;
  mirror_name: string | null;
}

// In the body and query rather than the path: an iOS album id has slashes in
// it, which some reverse proxies mangle even when encoded.
const ids = {
  /** The app's id for the phone. */
  deviceId: z.string().min(1).max(200),
  /** The album's id on the phone. */
  sourceId: z.string().min(1).max(500),
};

export async function albumMirrorRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  app.put('/', async (request): Promise<AlbumMirrorResult> => {
    const { userId } = auth(request);
    const body = z
      .object({
        ...ids,
        name: z
          .string()
          .trim()
          .min(1)
          .transform((name) => name.slice(0, 200)),
        assetIds: z.array(z.string().uuid()).max(100_000),
        /** An Android folder renamed on the phone gets a new id: the one its album mirrored. */
        previousSourceId: z.string().min(1).max(500).optional(),
        /** Make the album even with none of its photos in Platen yet (they wait for backup). */
        allowEmpty: z.boolean().optional(),
        /**
         * An album of the person's this phone album already fed (shared by hand
         * before mirroring existed): it becomes the mirror, whatever its name.
         */
        albumId: z.string().uuid().optional(),
      })
      .parse(request.body);
    const { deviceId, sourceId } = body;

    const outcome = await sql.begin(async (tx) => {
      const find = async (source: string) =>
        (
          await tx<MirrorRow[]>`
            SELECT id, name, mirror_name FROM albums
            WHERE owner_id = ${userId} AND mirror_device_id = ${deviceId} AND mirror_source_id = ${source}
            FOR UPDATE
          `
        )[0];

      let album = await find(sourceId);
      let created = false;
      let adopted = false;

      if (!album && body.previousSourceId) {
        album = await find(body.previousSourceId);
        if (album) await tx`UPDATE albums SET mirror_source_id = ${sourceId} WHERE id = ${album.id}`;
      }

      // Only the person's own photos, and none in the trash.
      const wanted = (
        await tx<{ id: string }[]>`
          SELECT id FROM assets
          WHERE id = ANY(${body.assetIds}::uuid[]) AND owner_id = ${userId} AND deleted_at IS NULL AND NOT in_secure
        `
      ).map((row) => row.id);

      if (!album) {
        // The album named, else one made by hand with this name that nobody else
        // can see: that becomes the mirror.
        const chosen = body.albumId
          ? await tx<MirrorRow[]>`
              SELECT id, name, mirror_name FROM albums
              WHERE id = ${body.albumId} AND owner_id = ${userId} AND mirror_source_id IS NULL
              FOR UPDATE
            `
          : [];
        const same =
          chosen.length > 0
            ? chosen
            : await tx<MirrorRow[]>`
                SELECT id, name, mirror_name FROM albums al
                WHERE owner_id = ${userId} AND mirror_source_id IS NULL
                  AND lower(btrim(name)) = lower(btrim(${body.name}))
                  AND NOT EXISTS (SELECT 1 FROM album_users WHERE album_id = al.id)
                  AND NOT EXISTS (SELECT 1 FROM album_invites WHERE album_id = al.id AND expires_at > now())
                  AND NOT EXISTS (
                    SELECT 1 FROM share_links
                    WHERE album_id = al.id AND (expires_at IS NULL OR expires_at > now())
                  )
                ORDER BY created_at
                LIMIT 2
                FOR UPDATE
              `;
        if (same.length === 1) {
          album = same[0]!;
          adopted = true;
          await tx`
            UPDATE albums SET mirror_device_id = ${deviceId}, mirror_source_id = ${sourceId}, mirror_name = ${body.name}
            WHERE id = ${album.id}
          `;
          album.mirror_name = body.name;
        } else if (wanted.length === 0 && !body.allowEmpty) {
          // Nothing of the person's own to show (a folder of photos saved from
          // someone else's album, say): no album yet.
          return null;
        } else {
          const [made] = await tx<MirrorRow[]>`
            INSERT INTO albums (owner_id, name, mirror_device_id, mirror_source_id, mirror_name)
            VALUES (${userId}, ${body.name}, ${deviceId}, ${sourceId}, ${body.name})
            ON CONFLICT DO NOTHING
            RETURNING id, name, mirror_name
          `;
          // Made a moment ago by a sync running alongside: use that one.
          album = made ?? (await find(sourceId));
          if (!album) throw new Error('Could not make the album.');
          created = made !== undefined;
        }
      }

      let renamed = false;
      if (album.mirror_name !== body.name) {
        // Renamed on the phone. Follow, unless it was renamed in Platen since.
        const follow = album.mirror_name === null || album.name === album.mirror_name;
        await tx`
          UPDATE albums SET mirror_name = ${body.name} ${follow ? tx`, name = ${body.name}` : tx``}
          WHERE id = ${album.id}
        `;
        renamed = follow && album.name !== body.name;
      }

      const added = await tx<{ asset_id: string }[]>`
        INSERT INTO album_assets (album_id, asset_id, added_by, via_mirror)
        SELECT ${album.id}, id, ${userId}, true FROM unnest(${wanted}::uuid[]) AS id
        ON CONFLICT DO NOTHING
        RETURNING asset_id
      `;
      // Some of those may only be back: photos the phone did not recognise for a
      // while, or that went to the trash and were restored. Not news to anyone.
      const back = new Set(
        added.length === 0
          ? []
          : (
              await tx<{ asset_id: string }[]>`
                SELECT asset_id FROM album_past_assets
                WHERE album_id = ${album.id} AND asset_id = ANY(${added.map((row) => row.asset_id)}::uuid[])
              `
            ).map((row) => row.asset_id),
      );
      const removed = await tx<{ asset_id: string }[]>`
        DELETE FROM album_assets
        WHERE album_id = ${album.id} AND via_mirror AND NOT (asset_id = ANY(${wanted}::uuid[]))
          -- Out of a locked album they would show everywhere: only a person decides that.
          AND NOT EXISTS (SELECT 1 FROM albums WHERE id = ${album.id} AND password_hash IS NOT NULL)
        RETURNING asset_id
      `;
      if (removed.length > 0) {
        await tx`
          INSERT INTO album_past_assets (album_id, asset_id)
          SELECT ${album.id}, id FROM unnest(${removed.map((row) => row.asset_id)}::uuid[]) AS id
          ON CONFLICT DO NOTHING
        `;
      }

      const changed = created || renamed || added.length > 0 || removed.length > 0;
      // A cover that is still in the album, else its newest photo.
      await tx`
        UPDATE albums al SET
          cover_asset_id = CASE
            WHEN al.cover_asset_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM album_assets WHERE album_id = al.id AND asset_id = al.cover_asset_id
            ) THEN al.cover_asset_id
            ELSE (
              SELECT aa.asset_id FROM album_assets aa JOIN assets a ON a.id = aa.asset_id
              WHERE aa.album_id = al.id AND a.deleted_at IS NULL AND a.live_photo_id IS NULL
              ORDER BY a.taken_at DESC NULLS LAST, a.id DESC
              LIMIT 1
            )
          END
          ${changed ? tx`, updated_at = now()` : tx``}
        WHERE al.id = ${album.id}
      `;

      return {
        albumId: album.id,
        created,
        adopted,
        added: added.length,
        news: added.map((row) => row.asset_id).filter((id) => !back.has(id)),
        removed: removed.length,
      };
    });

    if (!outcome) return { album: null, created: false, adopted: false, added: 0, removed: 0 };

    const row = await loadAccessibleAlbum(outcome.albumId, userId, 'read', 'evenLocked');
    const dto = toAlbumDto(row, userId);

    // Shared already: new photos from the phone album show in its feed, and
    // people hear about them, as when they are added by hand.
    if (outcome.news.length > 0 && dto.sharedWith.length > 0) {
      await sql`
        INSERT INTO album_activity (album_id, user_id, kind, body, asset_ids)
        VALUES (${outcome.albumId}, ${userId}, 'added', NULL, ${outcome.news}::uuid[])
      `;
      notifyAlbum(outcome.albumId, userId, {
        title: dto.name,
        body: addedText(row.owner_name, outcome.news.length, null),
        data: { albumId: outcome.albumId, assetId: outcome.news[0], kind: 'added' },
      });
    }

    return {
      album: dto,
      created: outcome.created,
      adopted: outcome.adopted,
      added: outcome.added,
      removed: outcome.removed,
    };
  });

  /**
   * The phone album is gone (or, with ?keep=true, the person stopped mirroring
   * it). The Platen album goes too only when nobody else has a stake in it;
   * otherwise it stays as an ordinary album.
   */
  app.delete('/', async (request) => {
    const { userId } = auth(request);
    const { deviceId, sourceId, keep } = z
      .object({ ...ids, keep: z.enum(['true', 'false']).optional() })
      .parse(request.query);

    const [album] = await sql<{ id: string; used: boolean }[]>`
      SELECT al.id,
        al.password_hash IS NOT NULL
        OR EXISTS (SELECT 1 FROM album_users WHERE album_id = al.id)
        OR EXISTS (SELECT 1 FROM album_invites WHERE album_id = al.id)
        OR EXISTS (SELECT 1 FROM share_links WHERE album_id = al.id)
        OR EXISTS (SELECT 1 FROM album_assets WHERE album_id = al.id AND NOT via_mirror)
        OR EXISTS (SELECT 1 FROM album_activity WHERE album_id = al.id AND kind = 'comment') AS used
      FROM albums al
      WHERE al.owner_id = ${userId} AND al.mirror_device_id = ${deviceId} AND al.mirror_source_id = ${sourceId}
    `;
    if (!album) return { deleted: false, albumId: null };

    if (keep !== 'true' && !album.used) {
      // Deleting an album never deletes the photos in it.
      await sql`DELETE FROM albums WHERE id = ${album.id}`;
      return { deleted: true, albumId: album.id };
    }

    await sql.begin(async (tx) => {
      await tx`
        UPDATE albums SET mirror_device_id = NULL, mirror_source_id = NULL, mirror_name = NULL
        WHERE id = ${album.id}
      `;
      // An ordinary album now: everything in it counts as put there by hand.
      await tx`UPDATE album_assets SET via_mirror = false WHERE album_id = ${album.id} AND via_mirror`;
    });
    return { deleted: false, albumId: album.id };
  });
}
