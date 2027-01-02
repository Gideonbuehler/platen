import { createHash, randomBytes } from 'node:crypto';
import { open } from 'node:fs/promises';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { BackupKey, NewBackupKey } from '@platen/shared';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { badRequest, unauthorized } from '../lib/errors.js';
import { namedForType, sniffMediaMime } from '../lib/media-types.js';
import { discardUpload, stageUpload } from '../lib/storage.js';
import { auth, requireAuth } from '../middleware/auth.js';
import { checkAccountPassword } from '../services/locks.js';
import { storeUpload } from './assets.js';

/**
 * Backup from an iPhone without an app: a shortcut in Apple's Shortcuts sends
 * recent photos here, on its own schedule. It cannot sign in or renew a
 * session, so it has a key, good for this one thing.
 */

const PREFIX = 'pbk_';
const MAX_KEYS = 10;
/** Should a shortcut send everything it found at once, rather than one by one. */
const MAX_FILES = 200;

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

interface KeyRow {
  id: string;
  name: string;
  received: number;
  created_at: Date;
  last_used_at: Date | null;
}

const toDto = (row: KeyRow): BackupKey => ({
  id: row.id,
  name: row.name,
  received: row.received,
  createdAt: row.created_at.toISOString(),
  lastUsedAt: row.last_used_at?.toISOString() ?? null,
});

async function keyOf(request: FastifyRequest): Promise<{ id: string; userId: string }> {
  // Typed in by hand on a phone: forgiving about spaces, and about "Bearer".
  const key = (request.headers.authorization ?? '').trim().replace(/^bearer\s+/i, '').trim();
  const [row] = key.startsWith(PREFIX)
    ? await sql<{ id: string; user_id: string }[]>`SELECT id, user_id FROM backup_keys WHERE key_hash = ${hashKey(key)}`
    : [];
  if (!row) throw unauthorized('That backup key is not valid. Make a new one in Platen, under Settings.');
  return { id: row.id, userId: row.user_id };
}

async function firstBytes(path: string): Promise<Buffer> {
  const file = await open(path, 'r');
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(16), 0, 16, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

export async function phoneBackupRoutes(app: FastifyInstance): Promise<void> {
  /** One or more files, as a form. What is already here, or in the trash, stays as it is. */
  app.post('/', async (request) => {
    const key = await keyOf(request);
    if (!request.isMultipart()) throw badRequest('Set Request Body to Form, with a File field holding the photo.');

    let added = 0;
    let existing = 0;
    for await (const part of request.files({ limits: { fileSize: config.MAX_UPLOAD_BYTES, files: MAX_FILES } })) {
      const staged = await stageUpload(part.file);
      let filename: string;
      let mimeType = part.mimetype || '';
      try {
        if (part.file.truncated || staged.size === 0) throw badRequest('The upload was cut short. Please try again.');
        mimeType = sniffMediaMime(await firstBytes(staged.tmpPath)) ?? mimeType;
        filename = namedForType(part.filename || 'iPhone photo', mimeType);
      } catch (err) {
        await discardUpload(staged.tmpPath);
        throw err;
      }
      // Counted one by one: a shortcut may be stopped halfway.
      const { duplicate } = await storeUpload(key.userId, staged, { filename, mimeType }, { leaveInTrash: true });
      if (duplicate) existing += 1;
      else added += 1;
      await sql`
        UPDATE backup_keys SET last_used_at = now(), received = received + ${duplicate ? 0 : 1} WHERE id = ${key.id}
      `;
    }
    if (added + existing === 0) throw badRequest('No photo was included. Set the File field to Repeat Item.');
    return { added, existing };
  });

  app.get('/keys', { preHandler: requireAuth }, async (request) => {
    const { userId } = auth(request);
    const rows = await sql<KeyRow[]>`
      SELECT id, name, received, created_at, last_used_at FROM backup_keys
      WHERE user_id = ${userId} ORDER BY created_at
    `;
    return rows.map(toDto);
  });

  /** Takes the password, as anything does that outlasts the hour of an access token. */
  app.post(
    '/keys',
    { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { userId } = auth(request);
      const { name, password } = z
        .object({ name: z.string().trim().min(1).max(60), password: z.string().min(1).max(200) })
        .parse(request.body);
      await checkAccountPassword(userId, password);
      const [{ count }] = await sql<[{ count: number }]>`
        SELECT COUNT(*)::int AS count FROM backup_keys WHERE user_id = ${userId}
      `;
      if (count >= MAX_KEYS) throw badRequest('Remove a backup key you no longer use first.');

      const key = PREFIX + randomBytes(32).toString('base64url');
      const [row] = await sql<KeyRow[]>`
        INSERT INTO backup_keys (user_id, name, key_hash) VALUES (${userId}, ${name}, ${hashKey(key)})
        RETURNING id, name, received, created_at, last_used_at
      `;
      return reply.code(201).send({ ...toDto(row!), key } satisfies NewBackupKey);
    },
  );

  app.delete('/keys/:id', { preHandler: requireAuth }, async (request, reply) => {
    const { userId } = auth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await sql`DELETE FROM backup_keys WHERE id = ${id} AND user_id = ${userId}`;
    return reply.code(204).send();
  });
}
