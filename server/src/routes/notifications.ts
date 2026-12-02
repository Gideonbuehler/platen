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

  /** What others did in your albums since a moment, oldest first, at most 50. */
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
             cardinality(ac.asset_ids) AS count,
             COALESCE(ac.asset_id, ac.asset_ids[1]) AS asset_id, ac.created_at
      FROM album_activity ac
      JOIN albums al ON al.id = ac.album_id
      LEFT JOIN users u ON u.id = ac.user_id
      WHERE ac.created_at > ${new Date(since)}
        AND (ac.user_id IS NULL OR ac.user_id <> ${userId})
        AND (al.owner_id = ${userId}
             OR EXISTS (SELECT 1 FROM album_users au WHERE au.album_id = al.id AND au.user_id = ${userId}))
        -- Someone joining is news to the owner only.
        AND (ac.kind <> 'joined' OR al.owner_id = ${userId})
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
