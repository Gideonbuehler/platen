import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { storeZip } from './zip.js';

const modified = new Date('2024-01-21T18:00:02Z');

it('is opened by the system unzipper, names and contents intact', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'platen-zip-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = [
    { name: 'IMG_1.HEIC', data: Buffer.from('still'), modified },
    { name: 'a/../IMG_1.MOV', data: Buffer.alloc(100_000, 7), modified },
  ];
  await writeFile(join(dir, 'live.zip'), storeZip(files));
  // Windows and macOS have a tar that reads zips; Linux has unzip.
  try {
    execFileSync('unzip', ['-q', 'live.zip'], { cwd: dir, stdio: 'pipe' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    execFileSync('tar', ['-xf', 'live.zip'], { cwd: dir, stdio: 'pipe' });
  }
  assert.deepEqual((await readdir(dir)).sort(), ['IMG_1.HEIC', 'a_.._IMG_1.MOV', 'live.zip']);
  assert.deepEqual(await readFile(join(dir, 'IMG_1.HEIC')), files[0]!.data);
  assert.deepEqual(await readFile(join(dir, 'a_.._IMG_1.MOV')), files[1]!.data);
});
