import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Asset, Page } from '@platen/shared';
import { sql } from '../db/index.js';
import { assetColumnsWithExif, toAssetDto, type AssetRow } from '../lib/mappers.js';
import { queryBoolean } from '../lib/query.js';
import { auth, requireAuth } from '../middleware/auth.js';
import { lockedError, unlockSecure, unlocksOf } from '../services/locks.js';

const PASSWORD_ATTEMPTS = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
const chosen = z.object({ ids: z.array(z.string().uuid()).min(1).max(1000) });

/** The secure folder: photos seen nowhere else, opened with the account's password. */
export async function secureRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  app.post('/unlock', PASSWORD_ATTEMPTS, async (request) => {
    const { password } = z.object({ password: z.string().min(1).max(200) }).parse(request.body);
    return unlockSecure(auth(request).userId, password);
  });

  /**
   * What is in it, newest first; or with `trashed`, every locked photo that was
   * deleted, those of locked albums included. The ordinary trash does not show
   * those, and they have to be got back from somewhere.
   */
  app.get('/', async (request) => {
    const { userId } = auth(request);
    const { trashed } = z.object({ trashed: queryBoolean.optional() }).parse(request.query);
    if (!(await unlocksOf(request)).secure) throw lockedError('The secure folder is locked.');
    const rows = await sql<AssetRow[]>`
      SELECT ${sql.unsafe(assetColumnsWithExif())}
      FROM assets a LEFT JOIN asset_exif e ON e.asset_id = a.id
      WHERE a.owner_id = ${userId} AND a.live_photo_id IS NULL
        AND ${trashed ? sql`a.is_locked AND a.deleted_at IS NOT NULL` : sql`a.in_secure AND a.deleted_at IS NULL`}
      ORDER BY a.taken_at DESC, a.id DESC
    `;
    return { items: rows.map(toAssetDto), nextCursor: null } satisfies Page<Asset>;
  });

  /** Takes no password: putting something away shows nothing. It leaves every album it was in. */
  app.post('/add', async (request) => {
    const { userId } = auth(request);
    const { ids } = chosen.parse(request.body);
    const moved = await sql.begin(async (tx) => {
      const rows = await tx<{ id: string }[]>`
        UPDATE assets SET in_secure = true
        WHERE id = ANY(${ids}::uuid[]) AND owner_id = ${userId} AND live_photo_id IS NULL AND deleted_at IS NULL
        RETURNING id
      `;
      const own = rows.map((row) => row.id);
      await tx`DELETE FROM album_assets WHERE asset_id = ANY(${own}::uuid[])`;
      await tx`UPDATE albums SET cover_asset_id = NULL WHERE cover_asset_id = ANY(${own}::uuid[])`;
      return own.length;
    });
    return { moved };
  });

  app.post('/remove', async (request) => {
    const { userId } = auth(request);
    const { ids } = chosen.parse(request.body);
    if (!(await unlocksOf(request)).secure) throw lockedError('The secure folder is locked.');
    const result = await sql`
      UPDATE assets SET in_secure = false WHERE id = ANY(${ids}::uuid[]) AND owner_id = ${userId} AND in_secure
    `;
    return { moved: result.count };
  });
}
