import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { GroupAsset, Page, PeopleGroup } from '@platen/shared';
import { sql } from '../db/index.js';
import { badRequest, notFound } from '../lib/errors.js';
import { assetColumnsWithExif, toAssetDto, type AssetRow } from '../lib/mappers.js';
import { auth, requireAuth } from '../middleware/auth.js';

/**
 * Groups of people: a name for several people together ("Family"). A group's
 * photos are the ones with any of its people in them, or, with `matchAll`,
 * only the ones with all of them together.
 */

interface GroupRow {
  id: string;
  name: string;
  match_all: boolean;
  created_at: Date;
  updated_at: Date;
  people: { id: string; name: string | null; coverFaceId: string | null }[] | null;
}

const toGroupDto = (row: GroupRow, assetCount: number, coverAssetId: string | null): PeopleGroup => ({
  id: row.id,
  name: row.name,
  matchAll: row.match_all,
  people: row.people ?? [],
  assetCount,
  coverAssetId,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const bodySchema = z.object({
  name: z.string().trim().min(1).max(200),
  personIds: z.array(z.string().uuid()).min(1).max(100),
  matchAll: z.boolean().default(false),
});

/** The group's photos, newest first, as a SQL fragment over `a` (assets). */
function groupPhotosWhere(personIds: string[], matchAll: boolean) {
  return matchAll
    ? sql`(
        SELECT COUNT(DISTINCT f.person_id) FROM faces f
        WHERE f.asset_id = a.id AND f.person_id = ANY(${personIds}::uuid[])
      ) = ${personIds.length}`
    : sql`EXISTS (
        SELECT 1 FROM faces f WHERE f.asset_id = a.id AND f.person_id = ANY(${personIds}::uuid[])
      )`;
}

export async function groupRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  const loadGroups = async (userId: string, id?: string): Promise<GroupRow[]> => sql<GroupRow[]>`
    SELECT g.id, g.name, g.match_all, g.created_at, g.updated_at,
           (
             SELECT json_agg(json_build_object('id', p.id, 'name', p.name, 'coverFaceId', p.cover_face_id)
                             ORDER BY p.name NULLS LAST)
             FROM people_group_members m JOIN people p ON p.id = m.person_id
             WHERE m.group_id = g.id
           ) AS people
    FROM people_groups g
    WHERE g.owner_id = ${userId} ${id ? sql`AND g.id = ${id}` : sql``}
    ORDER BY lower(g.name)
  `;

  /** Its photo count and newest photo, for the card. */
  const summarise = async (userId: string, row: GroupRow): Promise<PeopleGroup> => {
    const ids = (row.people ?? []).map((person) => person.id);
    if (ids.length === 0) return toGroupDto(row, 0, null);
    const [stats] = await sql<{ count: number; newest: string | null }[]>`
      SELECT COUNT(*)::int AS count,
             (ARRAY_AGG(a.id ORDER BY a.taken_at DESC))[1] AS newest
      FROM assets a
      WHERE a.owner_id = ${userId} AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked AND ${groupPhotosWhere(ids, row.match_all)}
    `;
    return toGroupDto(row, stats?.count ?? 0, stats?.newest ?? null);
  };

  const ownedPeople = async (userId: string, personIds: string[]) => {
    const rows = await sql<{ id: string }[]>`
      SELECT id FROM people WHERE owner_id = ${userId} AND id = ANY(${personIds}::uuid[])
    `;
    if (rows.length !== new Set(personIds).size) throw badRequest('Some of those people are not in your library.');
  };

  const loadOne = async (userId: string, id: string): Promise<GroupRow> => {
    const [row] = await loadGroups(userId, id);
    if (!row) throw notFound('That group no longer exists.');
    return row;
  };

  app.get('/', async (request) => {
    const { userId } = auth(request);
    const rows = await loadGroups(userId);
    return Promise.all(rows.map((row) => summarise(userId, row)));
  });

  app.get('/:id', async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return summarise(userId, await loadOne(userId, id));
  });

  app.post('/', async (request, reply) => {
    const { userId } = auth(request);
    const body = bodySchema.parse(request.body);
    await ownedPeople(userId, body.personIds);
    const id = await sql.begin(async (tx) => {
      const [group] = await tx<{ id: string }[]>`
        INSERT INTO people_groups (owner_id, name, match_all)
        VALUES (${userId}, ${body.name}, ${body.matchAll})
        RETURNING id
      `;
      for (const personId of new Set(body.personIds)) {
        await tx`INSERT INTO people_group_members (group_id, person_id) VALUES (${group!.id}, ${personId})`;
      }
      return group!.id;
    });
    return reply.code(201).send(await summarise(userId, await loadOne(userId, id)));
  });

  app.patch('/:id', async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = bodySchema.partial().parse(request.body);
    await loadOne(userId, id);
    if (body.personIds) await ownedPeople(userId, body.personIds);

    await sql.begin(async (tx) => {
      await tx`
        UPDATE people_groups SET
          name = COALESCE(${body.name ?? null}, name),
          match_all = COALESCE(${body.matchAll ?? null}, match_all),
          updated_at = now()
        WHERE id = ${id}
      `;
      if (body.personIds) {
        await tx`DELETE FROM people_group_members WHERE group_id = ${id}`;
        for (const personId of new Set(body.personIds)) {
          await tx`INSERT INTO people_group_members (group_id, person_id) VALUES (${id}, ${personId})`;
        }
      }
    });
    return summarise(userId, await loadOne(userId, id));
  });

  app.delete('/:id', async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    // The people and their photos stay; only the group goes.
    await sql`DELETE FROM people_groups WHERE id = ${id} AND owner_id = ${userId}`;
    return reply.code(204).send();
  });

  /**
   * The group's photos, newest first, each with how many of the group it
   * shows, so a widget can favour the ones with more of them together.
   */
  app.get('/:id/assets', async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const row = await loadOne(userId, id);
    const ids = (row.people ?? []).map((person) => person.id);
    if (ids.length === 0) return { items: [], nextCursor: null } satisfies Page<never>;

    const rows = await sql<(AssetRow & { group_people: number })[]>`
      SELECT ${sql.unsafe(assetColumnsWithExif())},
             (
               SELECT COUNT(DISTINCT f.person_id) FROM faces f
               WHERE f.asset_id = a.id AND f.person_id = ANY(${ids}::uuid[])
             )::int AS group_people
      FROM assets a
      LEFT JOIN asset_exif e ON e.asset_id = a.id
      WHERE a.owner_id = ${userId} AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked AND ${groupPhotosWhere(ids, row.match_all)}
      ORDER BY a.taken_at DESC, a.id DESC
    `;
    return {
      items: rows.map((asset) => ({ ...toAssetDto(asset), groupPeople: asset.group_people })),
      nextCursor: null,
    } satisfies Page<GroupAsset>;
  });
}
