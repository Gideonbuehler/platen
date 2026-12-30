import { sql } from '../db/index.js';
import { notFound } from '../lib/errors.js';
import { notifyPeople } from './notify.js';

export interface InviteRow {
  id: string;
  album_id: string;
  album_name: string;
  owner_id: string;
  cover_asset_id: string | null;
  cover_owner_id: string | null;
  inviter_name: string;
  can_edit: boolean;
  asset_count: number;
}

/**
 * A live invitation by its token. "Gone" and "expired" read the same, so a
 * token cannot be probed for whether it once existed.
 */
export async function findInvite(token: string): Promise<InviteRow> {
  const [row] = await sql<InviteRow[]>`
    SELECT i.id, i.album_id, al.name AS album_name, al.owner_id, cover.id AS cover_asset_id,
           cover.owner_id AS cover_owner_id, u.name AS inviter_name, i.can_edit,
           (SELECT COUNT(*)::int FROM album_assets aa JOIN assets a ON a.id = aa.asset_id
             WHERE aa.album_id = al.id AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked) AS asset_count
    FROM album_invites i
    JOIN albums al ON al.id = i.album_id
    JOIN users u ON u.id = i.created_by
    LEFT JOIN assets cover ON cover.id = al.cover_asset_id AND cover.deleted_at IS NULL
      AND NOT cover.is_locked AND NOT al.cover_hidden AND al.password_hash IS NULL
    WHERE i.token = ${token} AND i.expires_at > now()
  `;
  if (!row) throw notFound('This invitation is no longer valid. Ask for a new one.');
  return row;
}

/**
 * Joins `userId` to the invitation's album. Its owner, or someone already in
 * it, just lands there; their access is never lowered by an older link.
 */
export async function acceptInvite(token: string, userId: string): Promise<{ albumId: string }> {
  const invite = await findInvite(token);
  if (invite.owner_id === userId) return { albumId: invite.album_id };

  const joined = await sql`
    INSERT INTO album_users (album_id, user_id, can_edit)
    VALUES (${invite.album_id}, ${userId}, ${invite.can_edit})
    ON CONFLICT (album_id, user_id) DO UPDATE SET can_edit = album_users.can_edit OR EXCLUDED.can_edit
    RETURNING (xmax = 0) AS inserted
  `;
  await sql`UPDATE album_invites SET use_count = use_count + 1 WHERE id = ${invite.id}`;

  if ((joined[0] as { inserted?: boolean } | undefined)?.inserted) {
    await sql`
      INSERT INTO album_activity (album_id, user_id, kind) VALUES (${invite.album_id}, ${userId}, 'joined')
    `;
    const [me] = await sql<{ name: string }[]>`SELECT name FROM users WHERE id = ${userId}`;
    void notifyPeople([invite.owner_id], {
      title: invite.album_name,
      body: `${me?.name ?? 'Someone'} joined`,
      data: { albumId: invite.album_id, kind: 'joined' },
    }).catch(() => {});
  }
  return { albumId: invite.album_id };
}
