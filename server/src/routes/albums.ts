import { randomUUID } from 'node:crypto';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AlbumPin, Album, AlbumInvite } from '@platen/shared';
import { sql } from '../db/index.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { assetColumnsWithExif, toAssetDto, type AssetRow } from '../lib/mappers.js';
import { auth, requireAuth } from '../middleware/auth.js';

import {
  checkAccountPassword,
  lockedError,
  shownInAlbum,
  albumPin,
  checkPin,
  opensWith,
  setAlbumPin,
  unlockAlbum,
  unlocksOf,
  type Unlocks,
} from '../services/locks.js';
import { addedText, notifyAlbum } from '../services/notify.js';

/** How long an invitation link works. */
const INVITE_DAYS = 30;

const newPin = z.string().regex(/^[0-9]{4,6}$/, 'Use a PIN of 4 to 6 digits.');

interface AlbumRow {
  id: string;
  owner_id: string;
  name: string;
  description: string | null;
  cover_asset_id: string | null;
  cover_thumbhash: string | null;
  asset_count: number;
  created_at: Date;
  updated_at: Date;
  owner_name: string;
  shared_with: { id: string; name: string; email: string; canEdit: boolean }[] | null;
  /** The asking user's own share, if the album is shared with them: whether they may add. */
  can_edit: boolean | null;
  mirror_device_id: string | null;
  mirror_source_id: string | null;
  password_hash: string | null;
  /** What the asking user opens it with: a PIN of their own. Null until they choose one. */
  opens_with: string | null;
  opens_length: number | null;
  cover_hidden: boolean;
}

/** Its cover and size are left out while it is locked: `unlocked` says that this request has its password. */
export const toAlbumDto = (row: AlbumRow, userId: string, unlocked = false): Album => ({
  id: row.id,
  ownerId: row.owner_id,
  name: row.name,
  description: row.description,
  coverAssetId: row.cover_hidden || row.password_hash ? null : row.cover_asset_id,
  coverThumbhash: row.cover_hidden || row.password_hash ? null : row.cover_thumbhash,
  coverHidden: row.cover_hidden,
  locked: row.password_hash !== null,
  pinLength: row.password_hash ? row.opens_length : null,
  needsPin: row.password_hash !== null && row.opens_with === null,
  assetCount: row.password_hash && !unlocked ? 0 : Number(row.asset_count),
  sharedWith: row.shared_with ?? [],
  ownerName: row.owner_name,
  canEdit: row.owner_id === userId || row.can_edit === true,
  // Which phone album it mirrors: its owner's business only.
  mirror:
    row.owner_id === userId && row.mirror_device_id && row.mirror_source_id
      ? { deviceId: row.mirror_device_id, sourceId: row.mirror_source_id }
      : null,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

/** The columns of an album as seen by `userId`, for the queries below. */
const albumColumns = (userId: string) => sql`
  al.id, al.owner_id, al.name, al.description, cover.id AS cover_asset_id, cover.thumbhash AS cover_thumbhash,
  al.password_hash, ${opensWith(userId)} AS opens_with, al.cover_hidden,
  CASE WHEN al.owner_id = ${userId} THEN al.pin_length
       ELSE (SELECT album_pin_length FROM users WHERE id = ${userId}) END AS opens_length,
  al.created_at, al.updated_at, al.mirror_device_id, al.mirror_source_id,
  (SELECT name FROM users WHERE id = al.owner_id) AS owner_name,
  (SELECT COUNT(*)::int FROM album_assets aa JOIN assets a ON a.id = aa.asset_id
    WHERE aa.album_id = al.id AND a.deleted_at IS NULL AND a.live_photo_id IS NULL
      AND NOT a.in_secure AND (NOT a.is_locked OR al.password_hash IS NOT NULL)) AS asset_count,
  (SELECT COALESCE(json_agg(json_build_object('id', u.id, 'name', u.name, 'email', u.email, 'canEdit', au.can_edit)
                            ORDER BY au.joined_at), '[]'::json)
     FROM album_users au JOIN users u ON u.id = au.user_id
    WHERE au.album_id = al.id) AS shared_with,
  (SELECT au.can_edit FROM album_users au WHERE au.album_id = al.id AND au.user_id = ${userId}) AS can_edit
`;

/** Its chosen cover; or if that one is locked elsewhere, its newest photo that is not. */
const withCover = sql`
  LEFT JOIN LATERAL (
    SELECT a.id, a.thumbhash FROM assets a
    WHERE a.id = al.cover_asset_id AND NOT a.is_locked
    UNION ALL
    (SELECT a.id, a.thumbhash FROM assets chosen, album_assets aa JOIN assets a ON a.id = aa.asset_id
     WHERE chosen.id = al.cover_asset_id AND chosen.is_locked AND aa.album_id = al.id
       AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked
     ORDER BY a.taken_at DESC LIMIT 1)
    LIMIT 1
  ) cover ON true
`;

/**
 * Albums a user can see: their own, plus any shared with them. `canEdit`
 * distinguishes "can add photos" from "can rename or delete".
 *
 * One with a password also takes that, given by the request's unlock tokens.
 * `evenLocked` is for what shows nothing of it.
 */
export async function loadAccessibleAlbum(
  albumId: string,
  userId: string,
  need: 'read' | 'edit' | 'own',
  unlocks: Unlocks | 'evenLocked',
): Promise<AlbumRow> {
  const rows = await sql<AlbumRow[]>`
    SELECT ${albumColumns(userId)}
    FROM albums al ${withCover}
    WHERE al.id = ${albumId}
  `;

  const row = rows[0];
  if (!row) throw notFound('That album no longer exists.');

  const isOwner = row.owner_id === userId;
  const isShared = row.can_edit !== null;

  if (need === 'own' && !isOwner) throw forbidden('Only the album owner can do that.');
  if (need === 'edit' && !isOwner && row.can_edit !== true) {
    throw forbidden('You have read-only access to this album.');
  }
  if (need === 'read' && !isOwner && !isShared) {
    throw forbidden('You do not have access to that album.');
  }
  if (row.password_hash && unlocks !== 'evenLocked' && !unlocks.albumIds.includes(row.id)) {
    throw lockedError('This album is locked.');
  }

  return row;
}

/** An album as `userId` sees it now, locked or not. */
async function albumDto(id: string, userId: string, unlocks: Unlocks | 'evenLocked'): Promise<Album> {
  const row = await loadAccessibleAlbum(id, userId, 'read', 'evenLocked');
  return toAlbumDto(row, userId, unlocks !== 'evenLocked' && unlocks.albumIds.includes(id));
}

const PASSWORD_ATTEMPTS = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

export async function albumRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  /** Whether the person has a PIN for their locked albums, and its length. */
  app.get('/pin', async (request): Promise<AlbumPin> => ({ length: (await albumPin(auth(request).userId)).length }));

  /**
   * Changes the PIN, for every album the person has locked. Takes the present
   * one, or the account's password.
   */
  app.put('/pin', PASSWORD_ATTEMPTS, async (request, reply) => {
    const { userId } = auth(request);
    const { pin, currentPin, accountPassword } = z
      .object({ pin: newPin, currentPin: z.string().max(200).optional(), accountPassword: z.string().max(200).optional() })
      .parse(request.body);
    const { hash } = await albumPin(userId);
    if (currentPin && hash) await checkPin(userId, hash, currentPin);
    else await checkAccountPassword(userId, accountPassword ?? '');
    await setAlbumPin(userId, pin);
    return reply.code(204).send();
  });

  /** Opens a locked album for an hour, with the PIN of whoever asks. */
  app.post('/:id/unlock', PASSWORD_ATTEMPTS, async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { password } = z.object({ password: z.string().min(1).max(200) }).parse(request.body);
    const { password_hash, opens_with } = await loadAccessibleAlbum(id, userId, 'read', 'evenLocked');
    if (!password_hash) throw badRequest('This album is not locked.');
    if (!opens_with) throw badRequest('Choose a PIN of your own for locked albums first.');
    await checkPin(userId, opens_with, password);
    return unlockAlbum(userId, id, opens_with);
  });

  /** Locks it with its owner's PIN. `pin`: the first time, to choose one. */
  app.put('/:id/lock', PASSWORD_ATTEMPTS, async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { pin } = z.object({ pin: newPin.optional() }).parse(request.body ?? {});
    await loadAccessibleAlbum(id, userId, 'own', await unlocksOf(request));
    const present = await albumPin(userId);
    // Quietly locking with another PIN than the one just typed would lock the person out.
    if (present.hash && pin) throw badRequest('You already have a PIN for your locked albums. Reload, and lock it with that.');
    if (!present.hash && !pin) throw badRequest('Choose a PIN first.');
    const { hash, length } = present.hash ? present : await setAlbumPin(userId, pin!, false);
    await sql`UPDATE albums SET password_hash = ${hash}, pin_length = ${length} WHERE id = ${id}`;
    return unlockAlbum(userId, id, hash!);
  });

  /** Takes the lock off: its photos show everywhere again. */
  app.delete('/:id/lock', PASSWORD_ATTEMPTS, async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { accountPassword } = z.object({ accountPassword: z.string().max(200).optional() }).parse(request.body ?? {});
    if (accountPassword) await checkAccountPassword(userId, accountPassword);
    await loadAccessibleAlbum(id, userId, 'own', accountPassword ? 'evenLocked' : await unlocksOf(request));
    await sql`UPDATE albums SET password_hash = NULL, pin_length = NULL WHERE id = ${id}`;
    return reply.code(204).send();
  });

  app.get('/', async (request) => {
    const { userId } = auth(request);
    const rows = await sql<AlbumRow[]>`
      SELECT ${albumColumns(userId)}
      FROM albums al ${withCover}
      WHERE al.owner_id = ${userId}
         OR EXISTS (SELECT 1 FROM album_users au WHERE au.album_id = al.id AND au.user_id = ${userId})
      ORDER BY al.updated_at DESC
    `;
    return rows.map((row) => toAlbumDto(row, userId));
  });

  app.post('/', async (request, reply) => {
    const { userId } = auth(request);
    const body = z
      .object({
        name: z.string().min(1).max(200),
        description: z.string().max(2000).optional(),
        assetIds: z.array(z.string().uuid()).max(5000).optional(),
      })
      .parse(request.body);

    const albumId = await sql.begin(async (tx) => {
      const [album] = await tx<{ id: string }[]>`
        INSERT INTO albums (owner_id, name, description)
        VALUES (${userId}, ${body.name}, ${body.description ?? null})
        RETURNING id
      `;
      if (!album) throw badRequest('Could not create the album.');

      if (body.assetIds?.length) {
        // The owner filter here is what stops someone slipping another user's
        // asset id into the array.
        await tx`
          INSERT INTO album_assets (album_id, asset_id, added_by)
          SELECT DISTINCT ${album.id}::uuid, COALESCE(a.live_photo_id, a.id), ${userId}::uuid FROM assets a
          WHERE a.id = ANY(${body.assetIds}::uuid[]) AND a.owner_id = ${userId} AND NOT a.in_secure
          ON CONFLICT DO NOTHING
        `;
        await tx`
          UPDATE albums SET cover_asset_id = (
            SELECT asset_id FROM album_assets WHERE album_id = ${album.id} LIMIT 1
          ) WHERE id = ${album.id}
        `;
      }
      return album.id;
    });

    return reply.code(201).send(await albumDto(albumId, userId, 'evenLocked'));
  });

  app.get('/:id', async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    // Its name shows even while it is locked, over the question for the password.
    return albumDto(id, userId, await unlocksOf(request));
  });

  app.get('/:id/assets', async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const album = await loadAccessibleAlbum(id, userId, 'read', await unlocksOf(request));

    const rows = await sql<AssetRow[]>`
      SELECT ${sql.unsafe(assetColumnsWithExif())}
      FROM album_assets aa
      JOIN assets a ON a.id = aa.asset_id
      LEFT JOIN asset_exif e ON e.asset_id = a.id
      WHERE aa.album_id = ${id} AND a.deleted_at IS NULL AND a.live_photo_id IS NULL
        AND ${shownInAlbum(album.password_hash !== null)}
      ORDER BY a.taken_at DESC, a.id DESC
    `;
    return { items: rows.map(toAssetDto), nextCursor: null };
  });

  app.patch('/:id', async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(1).max(200).optional(),
        description: z.string().max(2000).nullable().optional(),
        coverAssetId: z.string().uuid().nullable().optional(),
        coverHidden: z.boolean().optional(),
      })
      .parse(request.body);

    const unlocks = await unlocksOf(request);
    await loadAccessibleAlbum(id, userId, 'own', unlocks);

    await sql`
      UPDATE albums SET
        name           = COALESCE(${body.name ?? null}, name),
        description    = ${body.description === undefined ? sql`description` : body.description},
        cover_hidden   = COALESCE(${body.coverHidden ?? null}, cover_hidden),
        cover_asset_id = ${body.coverAssetId === undefined ? sql`cover_asset_id` : body.coverAssetId}
      WHERE id = ${id}
    `;
    return albumDto(id, userId, unlocks);
  });

  app.delete('/:id', PASSWORD_ATTEMPTS, async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { pin } = z.object({ pin: z.string().max(200).optional() }).parse(request.body ?? {});
    // A locked one takes the PIN again, open or not: its photos show everywhere afterwards.
    const { password_hash } = await loadAccessibleAlbum(id, userId, 'own', pin ? 'evenLocked' : await unlocksOf(request));
    if (password_hash) {
      if (!pin) throw forbidden('Enter your PIN to delete a locked album.');
      await checkPin(userId, password_hash, pin);
    }
    // Deleting an album never deletes the photos in it.
    await sql`DELETE FROM albums WHERE id = ${id}`;
    return reply.code(204).send();
  });

  app.post('/:id/assets', async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { assetIds, caption, batch } = z
      .object({
        assetIds: z.array(z.string().uuid()).min(1).max(5000),
        /** Said with the photos: shown with them in the album's feed and on each photo. */
        caption: z.string().trim().max(2000).optional(),
        /**
         * Photos filed a few at a time while they upload. Calls with the same
         * id share one post in the feed, and people hear of it once, when
         * `done` comes with the last of them.
         */
        batch: z.object({ id: z.string().uuid(), done: z.boolean() }).optional(),
      })
      .parse(request.body);

    // Putting photos into a locked album shows nothing of it.
    const album = await loadAccessibleAlbum(id, userId, 'edit', 'evenLocked');

    const added = await sql<{ asset_id: string }[]>`
      INSERT INTO album_assets (album_id, asset_id, added_by)
      SELECT DISTINCT ${id}::uuid, COALESCE(a.live_photo_id, a.id), ${userId}::uuid FROM assets a
      WHERE a.id = ANY(${assetIds}::uuid[]) AND a.owner_id = ${userId} AND a.deleted_at IS NULL AND NOT a.in_secure
      ON CONFLICT DO NOTHING
      RETURNING asset_id
    `;

    let addedIds = added.map((row) => row.asset_id);
    const text = caption || null;
    if (addedIds.length > 0) {
      await sql`
        INSERT INTO album_activity (id, album_id, user_id, kind, body, asset_ids)
        VALUES (${batch?.id ?? randomUUID()}, ${id}, ${userId}, 'added', ${text}, ${addedIds}::uuid[])
        ON CONFLICT (id) DO UPDATE SET asset_ids = album_activity.asset_ids || EXCLUDED.asset_ids
        WHERE album_activity.album_id = ${id} AND album_activity.user_id = ${userId}
      `;
    }
    if (batch?.done) {
      const [post] = await sql<{ asset_ids: string[] }[]>`
        SELECT asset_ids FROM album_activity WHERE id = ${batch.id} AND album_id = ${id} AND user_id = ${userId}
      `;
      addedIds = post?.asset_ids ?? [];
    }

    if (addedIds.length > 0 && batch?.done !== false) {
      const [me] = await sql<{ name: string }[]>`SELECT name FROM users WHERE id = ${userId}`;
      notifyAlbum(id, userId, {
        title: album.name,
        body: addedText(me?.name ?? 'Someone', addedIds.length, text),
        data: { albumId: id, assetId: addedIds[0], kind: 'added' },
      });
    }

    await sql`
      UPDATE albums SET cover_asset_id = COALESCE(cover_asset_id, (
        SELECT asset_id FROM album_assets WHERE album_id = ${id} LIMIT 1
      )), updated_at = now() WHERE id = ${id}
    `;

    return { added: added.length };
  });

  app.delete('/:id/assets', async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { assetIds } = z
      .object({ assetIds: z.array(z.string().uuid()).min(1).max(5000) })
      .parse(request.body);

    const album = await loadAccessibleAlbum(id, userId, 'edit', await unlocksOf(request));
    // Someone it is shared with takes out only what they put in; the owner, anything.
    // What a phone album's mirror put in is remembered: the next sync may put
    // it back, which is not news (see albumMirrors.ts).
    await sql`
      WITH gone AS (
        DELETE FROM album_assets WHERE album_id = ${id} AND asset_id = ANY(${assetIds}::uuid[])
        ${album.owner_id === userId ? sql`` : sql`AND added_by = ${userId}`}
        RETURNING album_id, asset_id, via_mirror
      )
      INSERT INTO album_past_assets (album_id, asset_id)
      SELECT album_id, asset_id FROM gone WHERE via_mirror
      ON CONFLICT DO NOTHING
    `;
    return reply.code(204).send();
  });

  /** In-app sharing with another account on this server. */
  app.post('/:id/share', async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({ email: z.string().email(), canEdit: z.boolean().default(false) })
      .parse(request.body);

    const unlocks = await unlocksOf(request);
    await loadAccessibleAlbum(id, userId, 'own', unlocks);

    const targets = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${body.email}`;
    const target = targets[0];
    if (!target) throw notFound('No account on this server uses that email address.');
    if (target.id === userId) throw badRequest('You already own this album.');

    await sql`
      INSERT INTO album_users (album_id, user_id, can_edit)
      VALUES (${id}, ${target.id}, ${body.canEdit})
      ON CONFLICT (album_id, user_id) DO UPDATE SET can_edit = EXCLUDED.can_edit
    `;
    return albumDto(id, userId, unlocks);
  });

  app.delete('/:id/share/:userId', async (request, reply) => {
    const { userId } = auth(request);
    const params = z
      .object({ id: z.string().uuid(), userId: z.string().uuid() })
      .parse(request.params);

    // The owner takes anyone out; anyone may leave.
    await loadAccessibleAlbum(params.id, userId, params.userId === userId ? 'read' : 'own', 'evenLocked');
    await sql`DELETE FROM album_users WHERE album_id = ${params.id} AND user_id = ${params.userId}`;
    return reply.code(204).send();
  });

  /**
   * A link to join the album, to text to someone. Anyone who can add to the
   * album can invite; whoever joins gets the access chosen here.
   */
  app.post('/:id/invites', async (request) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { canEdit } = z.object({ canEdit: z.boolean().default(true) }).parse(request.body ?? {});
    // Inviting takes the right to add, so whoever invites can pass it on.
    await loadAccessibleAlbum(id, userId, 'edit', await unlocksOf(request));
    const grantEdit = canEdit;

    const token = randomBytes(18).toString('base64url');
    const [row] = await sql<{ expires_at: Date }[]>`
      INSERT INTO album_invites (album_id, created_by, token, can_edit, expires_at)
      VALUES (${id}, ${userId}, ${token}, ${grantEdit}, now() + (${`${INVITE_DAYS} days`})::interval)
      RETURNING expires_at
    `;
    return { token, canEdit: grantEdit, expiresAt: row!.expires_at.toISOString() } satisfies AlbumInvite;
  });
}
