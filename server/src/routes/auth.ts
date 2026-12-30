import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthResponse } from '@platen/shared';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { badRequest, conflict, forbidden, unauthorized } from '../lib/errors.js';
import { auth, requireAuth } from '../middleware/auth.js';
import {
  hashPassword,
  issueTokens,
  ownsRefreshToken,
  revokeAllForUser,
  revokeRefreshToken,
  rotateRefreshToken,
  toUserDto,
  verifyPassword,
  type UserRow,
} from '../services/auth.js';
import * as twoFactor from '../services/twoFactor.js';
import { acceptInvite, findInvite } from '../services/invites.js';

const USER_COLUMNS = sql`id, email, name, is_admin, quota_bytes, created_at, totp_enabled, theme`;

const credentials = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  deviceName: z.string().max(120).optional(),
});

const login = credentials.extend({
  // An authenticator code (6 digits) or a recovery code (xxxx-xxxx).
  code: z.string().max(20).optional(),
});

const registration = credentials.extend({
  name: z.string().min(1, 'Name is required').max(120),
  /** An invitation to a shared album: lets someone sign up while sign-ups are off, and joins them to it. */
  inviteToken: z.string().min(10).max(100).optional(),
});

/**
 * Per-address budget for the endpoints that check a password. Generous for a
 * person mistyping, useless to a script working through a wordlist.
 */
const PASSWORD_ATTEMPTS = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

export async function authRoutes(app: FastifyInstance): Promise<void> {
  /**
   * First-run bootstrap. The very first account created on a fresh server
   * becomes the admin and is always allowed, regardless of ALLOW_REGISTRATION —
   * otherwise a locked-down install could never be set up at all.
   */
  app.post('/register', PASSWORD_ATTEMPTS, async (request, reply) => {
    const body = registration.parse(request.body);

    const counts = await sql<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM users`;
    const isFirstUser = (counts[0]?.count ?? 0) === 0;

    // An invitation to a shared album is an invitation to the server too:
    // being sent one is how most people end up needing an account.
    const invite = body.inviteToken ? await findInvite(body.inviteToken) : null;
    if (!isFirstUser && !config.ALLOW_REGISTRATION && !invite) {
      throw forbidden('Registration is disabled on this server. Ask an administrator for an invite.');
    }

    const existing = await sql`SELECT 1 FROM users WHERE email = ${body.email}`;
    if (existing.length > 0) throw conflict('An account with that email already exists.');

    const passwordHash = await hashPassword(body.password);

    const [row] = await sql<UserRow[]>`
      INSERT INTO users (email, password_hash, name, is_admin)
      VALUES (${body.email}, ${passwordHash}, ${body.name}, ${isFirstUser})
      RETURNING ${USER_COLUMNS}
    `;
    if (!row) throw badRequest('Could not create the account.');
    if (body.inviteToken) await acceptInvite(body.inviteToken, row.id);

    const tokens = await issueTokens(row.id, row.is_admin, body.deviceName);
    const response: AuthResponse = { ...tokens, user: await toUserDto(row) };
    return reply.code(201).send(response);
  });

  app.post('/login', PASSWORD_ATTEMPTS, async (request) => {
    const body = login.parse(request.body);

    const rows = await sql<(UserRow & { password_hash: string })[]>`
      SELECT ${USER_COLUMNS}, password_hash FROM users WHERE email = ${body.email}
    `;
    const row = rows[0];

    // Always run a verify, even when the user does not exist, so response time
    // does not reveal which emails are registered.
    const ok = row
      ? await verifyPassword(row.password_hash, body.password)
      : await verifyPassword(
          '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHR2YWx1ZQ$0000000000000000000000000000000000000000000',
          body.password,
        );

    if (!row || !ok) throw unauthorized('Incorrect email or password.');

    // Asked only after the password is right, so the prompt reveals nothing
    // to someone guessing. Shares the password endpoint's rate limit, which is
    // what keeps a 6-digit code from being worked through.
    if (row.totp_enabled) {
      if (!body.code) throw twoFactor.twoFactorRequired();
      await twoFactor.checkCode(row.id, body.code);
    }

    const tokens = await issueTokens(row.id, row.is_admin, body.deviceName);
    const response: AuthResponse = { ...tokens, user: await toUserDto(row) };
    return response;
  });

  app.post('/refresh', async (request) => {
    const { refreshToken } = z
      .object({ refreshToken: z.string().min(1) })
      .parse(request.body);
    return rotateRefreshToken(refreshToken);
  });

  /**
   * A second session for the desktop app's folder backup, which runs while its
   * window is closed. The two cannot share one: each renewal replaces the
   * refresh token, and the other would be signed out. Asks for the refresh
   * token, not only the hour-long access token, so that a leaked access token
   * cannot be turned into a lasting session.
   */
  app.post('/device', { preHandler: requireAuth, ...PASSWORD_ATTEMPTS }, async (request) => {
    const { userId, isAdmin } = auth(request);
    const body = z
      .object({ refreshToken: z.string().min(1), deviceName: z.string().min(1).max(120) })
      .parse(request.body);
    if (!(await ownsRefreshToken(userId, body.refreshToken))) {
      throw unauthorized('Your session has expired. Please sign in again.');
    }
    return issueTokens(userId, isAdmin, body.deviceName);
  });

  app.post('/logout', async (request, reply) => {
    const { refreshToken } = z
      .object({ refreshToken: z.string().min(1) })
      .parse(request.body);
    await revokeRefreshToken(refreshToken);
    return reply.code(204).send();
  });

  app.get('/me', { preHandler: requireAuth }, async (request) => {
    const { userId } = auth(request);
    const rows = await sql<UserRow[]>`SELECT ${USER_COLUMNS} FROM users WHERE id = ${userId}`;
    const row = rows[0];
    if (!row) throw unauthorized('Your account no longer exists.');
    return toUserDto(row);
  });

  // --- two-step sign-in -------------------------------------------------------

  app.get('/2fa', { preHandler: requireAuth }, async (request) => twoFactor.status(auth(request).userId));

  /** Starts setup after re-checking the password: returns the secret and its QR code. */
  app.post('/2fa/setup', { preHandler: requireAuth, ...PASSWORD_ATTEMPTS }, async (request) => {
    const { userId } = auth(request);
    const { password } = z.object({ password: z.string().min(1) }).parse(request.body);
    await requirePassword(userId, password);
    return twoFactor.beginSetup(userId);
  });

  /** Confirms a code from the new secret and turns it on. Recovery codes are shown once. */
  app.post('/2fa/enable', { preHandler: requireAuth, ...PASSWORD_ATTEMPTS }, async (request) => {
    const { userId } = auth(request);
    const { code } = z.object({ code: z.string().min(6).max(20) }).parse(request.body);
    return { recoveryCodes: await twoFactor.enable(userId, code) };
  });

  /** Turns it off: needs the password and a current code (or a recovery code). */
  app.post('/2fa/disable', { preHandler: requireAuth, ...PASSWORD_ATTEMPTS }, async (request, reply) => {
    const { userId } = auth(request);
    const body = z.object({ password: z.string().min(1), code: z.string().min(6).max(20) }).parse(request.body);
    await requirePassword(userId, body.password);
    await twoFactor.checkCode(userId, body.code);
    await twoFactor.disable(userId);
    return reply.code(204).send();
  });

  app.patch('/me', { preHandler: requireAuth }, async (request) => {
    const { userId } = auth(request);
    const body = z
      .object({
        name: z.string().min(1).max(120).optional(),
        password: z.string().min(8).optional(),
        currentPassword: z.string().optional(),
        theme: z.string().regex(/^([a-z]{1,20}|hue-\d{1,3})$/).optional(),
      })
      .parse(request.body);

    if (body.password) {
      if (!body.currentPassword) {
        throw badRequest('Enter your current password to set a new one.');
      }
      const rows = await sql<{ password_hash: string }[]>`
        SELECT password_hash FROM users WHERE id = ${userId}
      `;
      const current = rows[0];
      if (!current || !(await verifyPassword(current.password_hash, body.currentPassword))) {
        throw unauthorized('Your current password is incorrect.');
      }
      await sql`UPDATE users SET password_hash = ${await hashPassword(body.password)} WHERE id = ${userId}`;
      // Changing a password signs every other device out.
      await revokeAllForUser(userId);
    }

    if (body.name) {
      await sql`UPDATE users SET name = ${body.name} WHERE id = ${userId}`;
    }

    if (body.theme) {
      await sql`UPDATE users SET theme = ${body.theme} WHERE id = ${userId}`;
    }

    const rows = await sql<UserRow[]>`SELECT ${USER_COLUMNS} FROM users WHERE id = ${userId}`;
    return toUserDto(rows[0]!);
  });

  /** Active sessions, so a user can see and revoke a lost phone. */
  app.get('/sessions', { preHandler: requireAuth }, async (request) => {
    const { userId } = auth(request);
    return sql`
      SELECT id, device_name, created_at, last_used_at, expires_at
      FROM refresh_tokens
      WHERE user_id = ${userId} AND revoked_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC
    `;
  });

  app.delete('/sessions/:id', { preHandler: requireAuth }, async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await sql`
      UPDATE refresh_tokens SET revoked_at = now()
      WHERE id = ${id} AND user_id = ${userId}
    `;
    return reply.code(204).send();
  });
}

async function requirePassword(userId: string, password: string): Promise<void> {
  const [row] = await sql<{ password_hash: string }[]>`SELECT password_hash FROM users WHERE id = ${userId}`;
  if (!row || !(await verifyPassword(row.password_hash, password))) {
    throw unauthorized('Your password is not correct.');
  }
}
