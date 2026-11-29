import { strict as assert } from 'node:assert';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { dbBackupStatus } from './dbBackups.js';

let dir: string;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'platen-dbb-'));
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});

const at = (iso: string) => new Date(iso);

describe('database backup status', () => {
  it('reports no folder as unavailable', async () => {
    const status = await dbBackupStatus(join(dir, 'missing'));
    assert.equal(status.available, false);
  });

  it('finds the newest dump and ignores everything else', async () => {
    await writeFile(join(dir, 'platen-2026-11-27_030000.dump'), 'old');
    await writeFile(join(dir, 'platen-2026-11-28_030000.dump'), 'newest!');
    await writeFile(join(dir, '.platen-2026-11-29_030000.dump.partial'), 'cut short');
    await writeFile(join(dir, 'notes.txt'), 'not a backup');
    await utimes(join(dir, 'platen-2026-11-27_030000.dump'), at('2026-11-27T03:00:00Z'), at('2026-11-27T03:00:00Z'));
    await utimes(join(dir, 'platen-2026-11-28_030000.dump'), at('2026-11-28T03:00:00Z'), at('2026-11-28T03:00:00Z'));

    const status = await dbBackupStatus(dir);
    assert.equal(status.count, 2);
    assert.equal(status.latestAt, '2026-11-28T03:00:00.000Z');
    assert.equal(status.latestBytes, 7);
    assert.equal(status.error, null);
  });

  it('reports a failure newer than the last good dump, and only then', async () => {
    const errorFile = join(dir, '.last-error');
    await writeFile(errorFile, '2026-11-29T03:00:00+0000\npg_dump: connection refused');
    await utimes(errorFile, at('2026-11-29T03:00:00Z'), at('2026-11-29T03:00:00Z'));
    let status = await dbBackupStatus(dir);
    assert.equal(status.error?.message, 'pg_dump: connection refused');

    await utimes(errorFile, at('2026-11-26T03:00:00Z'), at('2026-11-26T03:00:00Z'));
    status = await dbBackupStatus(dir);
    assert.equal(status.error, null, 'a failure older than the last good dump is stale');
  });
});
