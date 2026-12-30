import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ActivityPage, AlbumActivity, PhotoComment, PhotoSocial, ReactionSummary } from '@platen/shared';
import { sql } from '../db/index.js';
import { forbidden, notFound } from '../lib/errors.js';
import { assetColumnsWithExif, toAssetDto, type AssetRow } from '../lib/mappers.js';
import { auth, requireAuth } from '../middleware/auth.js';
import { shownInAlbum, unlocksOf } from '../services/locks.js';
import { notifyAlbum, notifyPeople } from '../services/notify.js';
import { loadAccessibleAlbum } from './albums.js';

/** Photos shown with an 'added' post in the feed; the rest are counted. */
const POST_PREVIEW = 9;
const FEED_PAGE = 30;

/** Reactions offered; anything else is refused, so the feed stays readable. */
export const REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👏'] as const;

interface ActivityRow {
  id: string;
  kind: AlbumActivity['kind'];
  user_id: string | null;
  user_name: string | null;
  body: string | null;
  asset_id: string | null;
  asset_ids: string[];
  created_at: Date;
}

/**
 * Shared albums as a conversation: a feed of what people added (with the
 * caption they said it with), what they said, and who joined; comments on
 * single photos; and a reaction per person per photo.
 *
 * Anyone who can see an album can comment and react in it. Adding photos
 * still takes the right to add (albums.ts).
 */
export async function albumSocialRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  app.get('/:id/activity', async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { before } = z.object({ before: z.string().datetime().optional() }).parse(request.query);
    const album = await loadAccessibleAlbum(id, userId, 'read', await unlocksOf(request));

    const rows = await sql<ActivityRow[]>`
      SELECT ac.id, ac.kind, ac.user_id, u.name AS user_name, ac.body, ac.asset_id, ac.asset_ids, ac.created_at
      FROM album_activity ac
      LEFT JOIN users u ON u.id = ac.user_id
      WHERE ac.album_id = ${id}
        ${before ? sql`AND ac.created_at < ${new Date(before)}` : sql``}
      ORDER BY ac.created_at DESC
      LIMIT ${FEED_PAGE + 1}
    `;
    const page = rows.slice(0, FEED_PAGE);

    // The photos each post brought, as long as they are still in the album.
    const wanted = [...new Set(page.flatMap((row) => row.asset_ids))];
    const present = wanted.length
      ? await sql<AssetRow[]>`
          SELECT ${sql.unsafe(assetColumnsWithExif())}
          FROM album_assets aa
          JOIN assets a ON a.id = aa.asset_id
          LEFT JOIN asset_exif e ON e.asset_id = a.id
          WHERE aa.album_id = ${id} AND a.deleted_at IS NULL AND a.live_photo_id IS NULL
            AND ${shownInAlbum(album.password_hash !== null)} AND a.id = ANY(${wanted}::uuid[])
        `
      : [];
    const byId = new Map(present.map((row) => [row.id, toAssetDto(row)]));

    const items: AlbumActivity[] = page.flatMap((row) => {
      const assets = row.asset_ids.flatMap((assetId) => (byId.has(assetId) ? [byId.get(assetId)!] : []));
      // A post whose photos have all been taken out again says nothing any more.
      if (row.kind === 'added' && assets.length === 0) return [];
      return [
        {
          id: row.id,
          kind: row.kind,
          user: row.user_id ? { id: row.user_id, name: row.user_name ?? '' } : null,
          body: row.body,
          assetId: row.asset_id,
          assets: assets.slice(0, POST_PREVIEW),
          assetCount: assets.length,
          createdAt: row.created_at.toISOString(),
        },
      ];
    });
    const last = page[page.length - 1];
    return {
      items,
      nextBefore: rows.length > FEED_PAGE && last ? last.created_at.toISOString() : null,
    } satisfies ActivityPage;
  });

  /** A comment on the album, or on one photo in it. */
  app.post('/:id/comments', async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({ body: z.string().trim().min(1).max(2000), assetId: z.string().uuid().optional() })
      .parse(request.body);
    const album = await loadAccessibleAlbum(id, userId, 'read', await unlocksOf(request));
    if (body.assetId) await assertInAlbum(id, body.assetId);

    const [row] = await sql<{ id: string; created_at: Date }[]>`
      INSERT INTO album_activity (album_id, user_id, kind, body, asset_id)
      VALUES (${id}, ${userId}, 'comment', ${body.body}, ${body.assetId ?? null})
      RETURNING id, created_at
    `;
    const [me] = await sql<{ name: string }[]>`SELECT name FROM users WHERE id = ${userId}`;
    const name = me?.name ?? 'Someone';
    notifyAlbum(id, userId, {
      title: album.name,
      body: body.assetId ? `${name} on a photo: ${body.body}` : `${name}: ${body.body}`,
      data: { albumId: id, assetId: body.assetId, kind: 'comment' },
    });
    const comment: PhotoComment = {
      id: row!.id,
      user: { id: userId, name },
      body: body.body,
      createdAt: row!.created_at.toISOString(),
    };
    return reply.code(201).send(comment);
  });

  /** Its author takes a comment back; the album's owner can take any down. */
  app.delete('/:id/comments/:commentId', async (request, reply) => {
    const { userId } = auth(request);
    const params = z.object({ id: z.string().uuid(), commentId: z.string().uuid() }).parse(request.params);
    const album = await loadAccessibleAlbum(params.id, userId, 'read', await unlocksOf(request));
    const [comment] = await sql<{ user_id: string | null }[]>`
      SELECT user_id FROM album_activity
      WHERE id = ${params.commentId} AND album_id = ${params.id} AND kind = 'comment'
    `;
    if (!comment) throw notFound('That comment is gone.');
    if (comment.user_id !== userId && album.owner_id !== userId) {
      throw forbidden('Only who wrote it, or the album’s owner, can delete a comment.');
    }
    await sql`DELETE FROM album_activity WHERE id = ${params.commentId}`;
    return reply.code(204).send();
  });

  /** A photo's caption, who added it, its reactions and comments. */
  app.get('/:id/assets/:assetId/social', async (request) => {
    const { userId } = auth(request);
    const params = z.object({ id: z.string().uuid(), assetId: z.string().uuid() }).parse(request.params);
    await loadAccessibleAlbum(params.id, userId, 'read', await unlocksOf(request));
    const added = await assertInAlbum(params.id, params.assetId);

    // The last one with something said: a post without a caption that brought
    // the photo back later does not take back what was said before.
    const [post] = await sql<{ body: string }[]>`
      SELECT body FROM album_activity
      WHERE album_id = ${params.id} AND kind = 'added' AND body IS NOT NULL AND ${params.assetId} = ANY(asset_ids)
      ORDER BY created_at DESC LIMIT 1
    `;
    const reactions = await reactionSummary(params.id, params.assetId, userId);
    const comments = await sql<{ id: string; user_id: string | null; user_name: string | null; body: string; created_at: Date }[]>`
      SELECT ac.id, ac.user_id, u.name AS user_name, ac.body, ac.created_at
      FROM album_activity ac LEFT JOIN users u ON u.id = ac.user_id
      WHERE ac.album_id = ${params.id} AND ac.kind = 'comment' AND ac.asset_id = ${params.assetId}
      ORDER BY ac.created_at ASC
    `;
    return {
      addedBy: added.added_by ? { id: added.added_by, name: added.added_by_name ?? '' } : null,
      addedAt: added.added_at.toISOString(),
      caption: post?.body ?? null,
      reactions,
      comments: comments.map((row) => ({
        id: row.id,
        user: row.user_id ? { id: row.user_id, name: row.user_name ?? '' } : null,
        body: row.body,
        createdAt: row.created_at.toISOString(),
      })),
    } satisfies PhotoSocial;
  });

  /** Reacts to a photo, changes the reaction, or (with null) takes it back. */
  app.put('/:id/assets/:assetId/reaction', async (request) => {
    const { userId } = auth(request);
    const params = z.object({ id: z.string().uuid(), assetId: z.string().uuid() }).parse(request.params);
    const { emoji } = z.object({ emoji: z.enum(REACTIONS).nullable() }).parse(request.body);
    const album = await loadAccessibleAlbum(params.id, userId, 'read', await unlocksOf(request));
    const added = await assertInAlbum(params.id, params.assetId);

    if (emoji === null) {
      await sql`
        DELETE FROM album_reactions
        WHERE album_id = ${params.id} AND asset_id = ${params.assetId} AND user_id = ${userId}
      `;
    } else {
      const [before] = await sql<{ emoji: string }[]>`
        SELECT emoji FROM album_reactions
        WHERE album_id = ${params.id} AND asset_id = ${params.assetId} AND user_id = ${userId}
      `;
      await sql`
        INSERT INTO album_reactions (album_id, asset_id, user_id, emoji)
        VALUES (${params.id}, ${params.assetId}, ${userId}, ${emoji})
        ON CONFLICT (album_id, asset_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = now()
      `;
      // Whoever added the photo hears about a new reaction to it, once.
      if (!before && added.added_by && added.added_by !== userId) {
        const [me] = await sql<{ name: string }[]>`SELECT name FROM users WHERE id = ${userId}`;
        void notifyPeople([added.added_by], {
          title: album.name,
          body: `${me?.name ?? 'Someone'} reacted ${emoji} to your photo`,
          data: { albumId: params.id, assetId: params.assetId, kind: 'reaction' },
        }).catch(() => {});
      }
    }
    return reactionSummary(params.id, params.assetId, userId);
  });
}

async function assertInAlbum(
  albumId: string,
  assetId: string,
): Promise<{ added_by: string | null; added_by_name: string | null; added_at: Date }> {
  const [row] = await sql<{ added_by: string | null; added_by_name: string | null; added_at: Date }[]>`
    SELECT aa.added_by, u.name AS added_by_name, aa.added_at
    FROM album_assets aa
    JOIN assets a ON a.id = aa.asset_id
    LEFT JOIN users u ON u.id = aa.added_by
    WHERE aa.album_id = ${albumId} AND aa.asset_id = ${assetId} AND a.deleted_at IS NULL AND a.live_photo_id IS NULL
      AND NOT a.in_secure AND (NOT a.is_locked OR EXISTS (SELECT 1 FROM albums WHERE id = ${albumId} AND password_hash IS NOT NULL))
  `;
  if (!row) throw notFound('That photo is not in this album.');
  return row;
}

async function reactionSummary(albumId: string, assetId: string, userId: string): Promise<ReactionSummary[]> {
  const rows = await sql<{ emoji: string; user_id: string; name: string }[]>`
    SELECT r.emoji, r.user_id, u.name
    FROM album_reactions r JOIN users u ON u.id = r.user_id
    WHERE r.album_id = ${albumId} AND r.asset_id = ${assetId}
    ORDER BY r.created_at ASC
  `;
  const byEmoji = new Map<string, ReactionSummary>();
  for (const row of rows) {
    const entry = byEmoji.get(row.emoji) ?? { emoji: row.emoji, count: 0, mine: false, names: [] };
    entry.count++;
    entry.names.push(row.name);
    if (row.user_id === userId) entry.mine = true;
    byEmoji.set(row.emoji, entry);
  }
  return [...byEmoji.values()].sort((a, b) => b.count - a.count);
}
