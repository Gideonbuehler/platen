import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ActivityNotice } from '@platen/shared';
import { sql } from '../db/index.js';
import { auth, requireAuth } from '../middleware/auth.js';

/**
 * The phone's side of shared-album notifications: registering where pushes
 * go, and, for a phone that cannot receive them, asking what is new.
 */
export async function notificationRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  app.post('/token', async (request, reply) => {
    const { userId } = auth(request);
    const body = z
      .object({ token: z.string().min(10).max(300), platform: z.enum(['android', 'ios', 'web']) })
      .parse(request.body);
    // A token belongs to one phone; signing in as someone else on it moves it.
    await sql`
      INSERT INTO push_tokens (token, user_id, platform) VALUES (${body.token}, ${userId}, ${body.platform})
      ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, updated_at = now()
    `;
    return reply.code(204).send();
  });

  app.delete('/token', async (request, reply) => {
    const { userId } = auth(request);
    const { token } = z.object({ token: z.string().min(10).max(300) }).parse(request.body);
    await sql`DELETE FROM push_tokens WHERE token = ${token} AND user_id = ${userId}`;
    return reply.code(204).send();
  });

  /**
   * What others did in your albums since a moment, oldest first, at most 50.
   *
   * The phone sends back the `createdAt` of the last notice it showed, so what
   * comes back has to be strictly newer than that, in what the phone knows: an
   * ISO string with milliseconds. Postgres keeps microseconds, so comparing
   * the two directly finds the last notice newer than itself, and the phone
   * announced it again at every check. Hence a whole millisecond later.
   */
  app.get('/activity', async (request) => {
    const { userId } = auth(request);
    const { since } = z.object({ since: z.string().datetime() }).parse(request.query);
    const rows = await sql<
      {
        id: string;
        album_id: string;
        album_name: string;
        kind: ActivityNotice['kind'];
        user_name: string | null;
        body: string | null;
        count: number;
        asset_id: string | null;
        created_at: Date;
      }[]
    >`
      SELECT ac.id, ac.album_id, al.name AS album_name, ac.kind, u.name AS user_name, ac.body,
             here.count, COALESCE(ac.asset_id, here.first) AS asset_id, ac.created_at
      FROM album_activity ac
      JOIN albums al ON al.id = ac.album_id
      LEFT JOIN album_users au ON au.album_id = al.id AND au.user_id = ${userId}
      LEFT JOIN users u ON u.id = ac.user_id
      -- The photos a post brought that are still in the album.
      CROSS JOIN LATERAL (
        SELECT COUNT(*)::int AS count,
               (array_agg(a.id ORDER BY array_position(ac.asset_ids, a.id)))[1] AS first
        FROM album_assets aa JOIN assets a ON a.id = aa.asset_id
        WHERE aa.album_id = ac.album_id AND aa.asset_id = ANY(ac.asset_ids) AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked
      ) here
      WHERE ac.created_at >= ${new Date(Date.parse(since) + 1)}
        AND (ac.user_id IS NULL OR ac.user_id <> ${userId})
        -- Nothing of a locked album shows on a lock screen.
        AND al.password_hash IS NULL
        -- Your own album, or one you were already in when it happened: what
        -- was there when you joined is not news.
        AND (al.owner_id = ${userId} OR au.joined_at <= ac.created_at)
        -- Someone joining is news to the owner only.
        AND (ac.kind <> 'joined' OR al.owner_id = ${userId})
        -- Photos taken out again since were not added, as far as anyone can see.
        AND (ac.kind <> 'added' OR here.count > 0)
      ORDER BY ac.created_at ASC
      LIMIT 50
    `;
    return rows.map(
      (row): ActivityNotice => ({
        id: row.id,
        albumId: row.album_id,
        albumName: row.album_name,
        kind: row.kind,
        userName: row.user_name ?? 'Someone',
        body: row.body,
        count: Number(row.count),
        assetId: row.asset_id,
        createdAt: row.created_at.toISOString(),
      }),
    );
  });
}
