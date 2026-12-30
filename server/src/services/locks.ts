import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { SignJWT, jwtVerify } from 'jose';
import type { UnlockResponse } from '@platen/shared';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { HttpError, forbidden } from '../lib/errors.js';
import { auth } from '../middleware/auth.js';
import { hashPassword, verifyPassword } from './auth.js';

/**
 * Albums with a password, and the secure folder.
 *
 * Entering the password gets an unlock token: for one person, one album (or
 * their secure folder), and an hour. Clients keep it in memory, send it along
 * (`X-Platen-Unlock`, or `?unlock=` on media URLs), and forget it when the
 * person leaves. It is worth nothing without that person's access token, and
 * stops working when the password is changed.
 */

const secret = new TextEncoder().encode(config.JWT_SECRET);
const ISSUER = 'platen-unlock';
const TTL_SECONDS = 60 * 60;
const SECURE = 'secure';

/** Changes with the password, and gives nothing of it away. */
const stamp = (passwordHash: string) => createHash('sha256').update(passwordHash).digest('base64url').slice(0, 16);

async function signUnlock(userId: string, scope: string, passwordHash: string): Promise<UnlockResponse> {
  const token = await new SignJWT({ v: stamp(passwordHash) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setAudience(scope)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${TTL_SECONDS}s`)
    .sign(secret);
  return { token, expiresIn: TTL_SECONDS };
}

/** What this request has the passwords of. */
export interface Unlocks {
  /** The secure folder: any locked photo of their own, since the account's password can reset the albums' too. */
  secure: boolean;
  albumIds: string[];
}

const NONE: Unlocks = { secure: false, albumIds: [] };

function tokensOf(request: FastifyRequest): string[] {
  const header = request.headers['x-platen-unlock'];
  if (typeof header === 'string') return header.split(',').slice(0, 20);
  if (request.routeOptions.config?.allowQueryToken) {
    const query = (request.query as Record<string, unknown> | undefined)?.unlock;
    if (typeof query === 'string') return query.split(',').slice(0, 20);
  }
  return [];
}

/**
 * What opens a locked album (`al`) for this person: its owner's PIN for its
 * owner, and for the people in it the one they have themselves. So nobody has
 * to give theirs away. Null for someone in it who has not chosen one.
 */
export const opensWith = (userId: string) =>
  sql`CASE WHEN al.owner_id = ${userId} THEN al.password_hash
           ELSE (SELECT album_pin_hash FROM users WHERE id = ${userId}) END`;

export async function unlocksOf(request: FastifyRequest): Promise<Unlocks> {
  const tokens = tokensOf(request);
  if (tokens.length === 0) return NONE;
  const { userId } = auth(request);

  const scopes = new Map<string, string>();
  for (const token of tokens) {
    try {
      const { payload } = await jwtVerify(token.trim(), secret, { issuer: ISSUER, subject: userId });
      if (typeof payload.aud === 'string') scopes.set(payload.aud, String(payload.v));
    } catch {
      // Expired, or someone else's: as good as none.
    }
  }
  if (scopes.size === 0) return NONE;

  const wantsSecure = scopes.get(SECURE);
  const [user] = wantsSecure
    ? await sql<{ password_hash: string }[]>`SELECT password_hash FROM users WHERE id = ${userId}`
    : [];
  const ids = [...scopes.keys()].filter((scope) => scope !== SECURE);
  const albums = ids.length
    ? await sql<{ id: string; opens_with: string | null }[]>`
        SELECT id, ${opensWith(userId)} AS opens_with FROM albums al
        WHERE id = ANY(${ids}::uuid[]) AND password_hash IS NOT NULL
          AND (owner_id = ${userId}
               OR EXISTS (SELECT 1 FROM album_users au WHERE au.album_id = al.id AND au.user_id = ${userId}))
      `
    : [];
  return {
    secure: user !== undefined && stamp(user.password_hash) === wantsSecure,
    albumIds: albums
      .filter((album) => album.opens_with && stamp(album.opens_with) === scopes.get(album.id))
      .map((album) => album.id),
  };
}

/**
 * Photos of one's own that may be shown or changed by id: those that are not
 * locked, and those whose password this request has. Expects assets as `a`.
 */
export const mayTouch = (unlocks: Unlocks) =>
  unlocks.secure
    ? sql`true`
    : unlocks.albumIds.length === 0
      ? sql`NOT a.is_locked`
      : sql`(NOT a.is_locked OR (NOT a.in_secure AND EXISTS (
          SELECT 1 FROM album_assets ul
          WHERE ul.asset_id = COALESCE(a.live_photo_id, a.id) AND ul.album_id = ANY(${unlocks.albumIds}::uuid[]))))`;

/**
 * Photos an album shows once it is open itself: never the secure folder's, and
 * one locked by another album only if this one is locked too.
 */
export const shownInAlbum = (albumIsLocked: boolean) =>
  albumIsLocked ? sql`NOT a.in_secure` : sql`NOT a.is_locked`;

export const lockedError = (message: string) => new HttpError(423, 'locked', message);

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------

/**
 * Wrong guesses, by person and lock. An album's password may be four digits,
 * which the per-address limit on requests alone would not protect for long.
 */
const misses = new Map<string, { count: number; until: number }>();
const MAX_MISSES = 10;
const MISS_WINDOW_MS = 15 * 60_000;

async function check(key: string, passwordHash: string, password: string, wrong: string): Promise<void> {
  const now = Date.now();
  for (const [other, entry] of misses) if (entry.until < now) misses.delete(other);
  const missed = misses.get(key);
  if (missed && missed.count >= MAX_MISSES) {
    throw new HttpError(429, 'too_many_attempts', 'Too many wrong passwords. Try again in 15 minutes.');
  }
  // Counted before the slow comparison, so that guesses sent all at once count too.
  misses.set(key, { count: (missed?.count ?? 0) + 1, until: now + MISS_WINDOW_MS });
  if (!(await verifyPassword(passwordHash, password))) throw forbidden(wrong);
  misses.delete(key);
}

export async function checkAccountPassword(userId: string, password: string): Promise<string> {
  const [user] = await sql<{ password_hash: string }[]>`SELECT password_hash FROM users WHERE id = ${userId}`;
  if (!user) throw forbidden();
  await check(`${userId}:${SECURE}`, user.password_hash, password, 'That is not your account password.');
  return user.password_hash;
}

export async function unlockSecure(userId: string, password: string): Promise<UnlockResponse> {
  return signUnlock(userId, SECURE, await checkAccountPassword(userId, password));
}

export interface StoredPin {
  hash: string | null;
  length: number | null;
}

/** The person's PIN for the locked albums they own or are in, if they have chosen one. */
export async function albumPin(userId: string): Promise<StoredPin> {
  const [pin] = await sql<StoredPin[]>`
    SELECT album_pin_hash AS hash, album_pin_length AS length FROM users WHERE id = ${userId}`;
  if (!pin) throw forbidden();
  return pin;
}

/** Sets it, and (`everywhere`) locks all their locked albums with it from now on. */
export async function setAlbumPin(userId: string, pin: string, everywhere = true): Promise<StoredPin> {
  const hash = await hashPassword(pin);
  await sql.begin(async (tx) => {
    await tx`UPDATE users SET album_pin_hash = ${hash}, album_pin_length = ${pin.length} WHERE id = ${userId}`;
    if (everywhere) {
      await tx`
        UPDATE albums SET password_hash = ${hash}, pin_length = ${pin.length}
        WHERE owner_id = ${userId} AND password_hash IS NOT NULL`;
    }
    // For the testing phase; see migration 021.
    await tx`
      INSERT INTO plain_album_pins (user_id, pin) VALUES (${userId}, ${pin})
      ON CONFLICT (user_id) DO UPDATE SET pin = EXCLUDED.pin`;
  });
  return { hash, length: pin.length };
}

/** Counted over all their albums, so that more of them do not mean more guesses. */
export const checkPin = (userId: string, hash: string, pin: string): Promise<void> =>
  check(`${userId}:pin`, hash, pin, 'That PIN is not correct.');

/** For whoever has just given the PIN that opens it for them, or set it. */
export const unlockAlbum = (userId: string, albumId: string, passwordHash: string): Promise<UnlockResponse> =>
  signUnlock(userId, albumId, passwordHash);
