import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { InviteInfo } from '@platen/shared';
import { notFound } from '../lib/errors.js';
import { sendFile } from '../lib/send-file.js';
import { thumbDir, thumbsPath } from '../lib/storage.js';
import { auth, requireAuth } from '../middleware/auth.js';
import { acceptInvite, findInvite } from '../services/invites.js';

const tokenParam = z.object({ token: z.string().min(10).max(100) });

/**
 * Invitations to a shared album, texted as a link. Looking one up needs no
 * account, so the page it opens can show what it is an invitation to before
 * someone signs in or creates an account to accept it.
 */
export async function inviteRoutes(app: FastifyInstance): Promise<void> {
  // Guessing tokens is pointless (144 random bits), but cheap to discourage.
  const lookupLimit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

  app.get('/:token', lookupLimit, async (request) => {
    const { token } = tokenParam.parse(request.params);
    const invite = await findInvite(token);
    return {
      albumId: invite.album_id,
      albumName: invite.album_name,
      invitedBy: invite.inviter_name,
      assetCount: invite.asset_count,
      canEdit: invite.can_edit,
      hasCover: invite.cover_owner_id !== null,
      canRegister: true,
    } satisfies InviteInfo;
  });

  /** The album's cover, small, for the invitation page. */
  app.get('/:token/cover', lookupLimit, async (request, reply) => {
    const { token } = tokenParam.parse(request.params);
    const invite = await findInvite(token);
    if (!invite.cover_asset_id || !invite.cover_owner_id) throw notFound('This album has no cover.');
    return sendFile(
      reply,
      join(thumbsPath(thumbDir(invite.cover_owner_id, invite.cover_asset_id)), 'thumb.webp'),
      'image/webp',
      { cacheControl: 'private, max-age=300' },
    );
  });

  app.post('/:token/accept', { preHandler: requireAuth }, async (request) => {
    const { userId } = auth(request);
    const { token } = tokenParam.parse(request.params);
    return acceptInvite(token, userId);
  });
}
