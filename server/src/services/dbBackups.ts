import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { DbBackupStatus } from '@platen/shared';

/**
 * What the nightly database backups look like from here.
 *
 * The platen-db-backup container writes them; Platen only reads the folder,
 * mapped read-only, so Settings can say whether backups are actually
 * happening rather than leaving that to trust.
 */
export async function dbBackupStatus(dir: string): Promise<DbBackupStatus> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return { available: false, count: 0, latestAt: null, latestBytes: null, error: null };
  }

  const dumps = await Promise.all(
    names
      .filter((name) => /^platen-.+\.dump$/.test(name))
      .map(async (name) => ({ name, info: await stat(join(dir, name)) })),
  );
  dumps.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs);
  const latest = dumps[0];

  // The backup script leaves .last-error when a dump fails and removes it on
  // the next success; only a failure newer than the last good dump counts.
  let error: DbBackupStatus['error'] = null;
  try {
    const path = join(dir, '.last-error');
    const info = await stat(path);
    if (!latest || info.mtimeMs > latest.info.mtimeMs) {
      const text = (await readFile(path, 'utf8')).trim();
      const [, ...message] = text.split('\n');
      error = { at: info.mtime.toISOString(), message: message.join('\n').slice(0, 500) || 'pg_dump failed' };
    }
  } catch {
    // No error file: the last attempt succeeded, or none has run yet.
  }

  return {
    available: true,
    count: dumps.length,
    latestAt: latest ? latest.info.mtime.toISOString() : null,
    latestBytes: latest ? latest.info.size : null,
    error,
  };
}
