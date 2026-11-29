import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import type { TwoFactorSetup } from '@platen/shared';
import { sql } from '../db/index.js';
import { HttpError } from '../lib/errors.js';
import { generateSecret, otpauthUrl, verifyCode } from '../lib/totp.js';
import { hashPassword, verifyPassword } from './auth.js';

/**
 * Two-step sign-in: a code from an authenticator app after the password.
 *
 * Recovery codes are the way back in without the phone: ten single-use codes
 * shown once at setup, stored as argon2 hashes like passwords.
 */

const RECOVERY_CODE_COUNT = 10;
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export const twoFactorRequired = () =>
  new HttpError(401, 'two_factor_required', 'Enter the 6-digit code from your authenticator app.');

export const invalidCode = () =>
  new HttpError(401, 'invalid_code', 'That code is not valid. Codes change every 30 seconds.');

interface TwoFactorRow {
  id: string;
  email: string;
  totp_secret: string | null;
  totp_enabled: boolean;
  totp_last_step: string | null;
  recovery_codes: string[];
}

async function load(userId: string): Promise<TwoFactorRow> {
  const [row] = await sql<TwoFactorRow[]>`
    SELECT id, email, totp_secret, totp_enabled, totp_last_step::text, recovery_codes
    FROM users WHERE id = ${userId}
  `;
  if (!row) throw new HttpError(404, 'not_found', 'No such user.');
  return row;
}

/** xxxx-xxxx, avoiding characters that are easy to misread. */
function newRecoveryCode(): string {
  const bytes = randomBytes(8);
  const chars = [...bytes].map((b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

/** Starts setup: a fresh secret, not in force until a code from it is confirmed. */
export async function beginSetup(userId: string): Promise<TwoFactorSetup> {
  const row = await load(userId);
  if (row.totp_enabled) throw new HttpError(409, 'conflict', 'Two-step sign-in is already on.');

  const secret = generateSecret();
  await sql`UPDATE users SET totp_secret = ${secret} WHERE id = ${userId}`;
  const url = otpauthUrl(secret, row.email);
  const qrSvg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  return { secret, otpauthUrl: url, qrSvg };
}

/** Confirms the first code, turns two-step sign-in on, and returns recovery codes. */
export async function enable(userId: string, code: string): Promise<string[]> {
  const row = await load(userId);
  if (row.totp_enabled) throw new HttpError(409, 'conflict', 'Two-step sign-in is already on.');
  if (!row.totp_secret) throw new HttpError(400, 'bad_request', 'Start setup first.');

  const step = verifyCode(row.totp_secret, code, null);
  if (step === null) throw invalidCode();

  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  const hashes = await Promise.all(codes.map((c) => hashPassword(c)));
  await sql`
    UPDATE users SET totp_enabled = true, totp_last_step = ${step}, recovery_codes = ${hashes}
    WHERE id = ${userId}
  `;
  return codes;
}

/**
 * Checks a sign-in code: an authenticator code, or failing that a recovery
 * code, which is then used up. Throws if neither matches.
 */
export async function checkCode(userId: string, code: string): Promise<void> {
  const row = await load(userId);
  if (!row.totp_enabled || !row.totp_secret) return;

  const lastStep = row.totp_last_step === null ? null : Number(row.totp_last_step);
  const step = verifyCode(row.totp_secret, code, lastStep);
  if (step !== null) {
    await sql`UPDATE users SET totp_last_step = ${step} WHERE id = ${userId}`;
    return;
  }

  const recovery = code.trim().toLowerCase();
  if (/^[a-z0-9]{4}-?[a-z0-9]{4}$/.test(recovery)) {
    const normalised = recovery.includes('-') ? recovery : `${recovery.slice(0, 4)}-${recovery.slice(4)}`;
    for (const hash of row.recovery_codes) {
      if (await verifyPassword(hash, normalised)) {
        await sql`UPDATE users SET recovery_codes = array_remove(recovery_codes, ${hash}) WHERE id = ${userId}`;
        return;
      }
    }
  }
  throw invalidCode();
}

export async function status(userId: string): Promise<{ enabled: boolean; recoveryCodesLeft: number }> {
  const row = await load(userId);
  return { enabled: row.totp_enabled, recoveryCodesLeft: row.totp_enabled ? row.recovery_codes.length : 0 };
}

/** Turns it off. Callers check the password (and a code) first; admins skip that. */
export async function disable(userId: string): Promise<void> {
  await sql`
    UPDATE users SET totp_enabled = false, totp_secret = NULL, totp_last_step = NULL, recovery_codes = '{}'
    WHERE id = ${userId}
  `;
}
