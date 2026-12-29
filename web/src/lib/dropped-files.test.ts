import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { expandDroppedEntries } from './dropped-files';

type Entry = NonNullable<Parameters<typeof expandDroppedEntries>[0][number]>;

const file = (name: string, type = ''): Entry => ({
  isFile: true,
  isDirectory: false,
  name,
  file: (done) => done(new File(['x'], name, { type })),
});
const locked = (name: string): Entry => ({
  isFile: true,
  isDirectory: false,
  name,
  file: (_done, fail) => fail(new Error('locked')),
});
/** Hands out 100 entries at a time, as browsers do. */
const folder = (name: string, children: Entry[]): Entry => ({
  isFile: false,
  isDirectory: true,
  name,
  createReader: () => {
    let at = 0;
    return { readEntries: (done) => done(children.slice(at, (at += 100))) };
  },
});

it('collects photos from nested folders and ignores everything else', async () => {
  const drop = folder('Photos', [
    file('a.jpg', 'image/jpeg'),
    file('Thumbs.db'),
    folder('RAW', [file('b.ARW'), file('b.xmp'), locked('c.jpg')]),
  ]);
  const result = await expandDroppedEntries([drop, null]);
  assert.deepEqual(result.files.map((f) => f.name), ['a.jpg', 'b.ARW']);
  assert.equal(result.unreadable, 1);
  assert.equal(result.limit, null);
});

it('says when a drop was cut off, and only then', async () => {
  const drop = folder('Many', Array.from({ length: 250 }, (_, i) => file(`${i}.jpg`)));
  const cut = await expandDroppedEntries([drop], 249);
  assert.equal(cut.files.length, 249);
  assert.equal(cut.limit, 249);
  assert.equal((await expandDroppedEntries([drop], 250)).limit, null);
});
