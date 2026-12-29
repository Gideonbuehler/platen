import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import sharp from 'sharp';
import { heicColorProfile, heicToPng, isHeic } from './heic.js';

// Red, green / blue, white quarters, 640 x 400, HEVC inside.
const fixture = readFile(new URL('../../test/fixtures/quarters.heic', import.meta.url));

it('decodes a HEIC the right way round', async () => {
  const { data, info } = await sharp(await heicToPng(await fixture)).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [640, 400, 3]);
  const strongest = (x: number, y: number) => {
    const at = (y * info.width + x) * 3;
    return [...data.subarray(at, at + 3)].map((value) => (value > 180 ? 1 : 0)).join('');
  };
  assert.deepEqual([strongest(50, 50), strongest(590, 50), strongest(50, 350), strongest(590, 350)], ['100', '010', '001', '111']);
});

it('fails, rather than hanging, on a damaged file', async () => {
  await assert.rejects(heicToPng((await fixture).subarray(0, 200)));
});

it('tells HEIC from the formats sharp reads itself', async () => {
  assert.equal(isHeic(await fixture), true);
  const ftyp = (brand: string) => Buffer.from(`\0\0\0\x18ftyp${brand}\0\0\0\0mif1miaf`, 'latin1');
  assert.equal(isHeic(ftyp('avif')), false);
  assert.equal(isHeic(ftyp('qt  ')), false);
  assert.equal(isHeic(Buffer.from('\xff\xd8\xff\xe0 heic heic heic', 'latin1')), false);
});

it('carries the colour profile across', async () => {
  const p3 = (await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).withIccProfile('p3').png().toBuffer());
  const profile = (await sharp(p3).metadata()).icc!;
  const box = Buffer.concat([Buffer.alloc(4), Buffer.from('colrprof'), profile]);
  box.writeUInt32BE(box.length, 0);
  // After the file rather than in its item properties: found the same way.
  const tagged = Buffer.concat([await fixture, box]);
  assert.deepEqual(heicColorProfile(tagged), profile);
  assert.equal(heicColorProfile(await fixture), null);
  assert.deepEqual((await sharp(await heicToPng(tagged)).metadata()).icc, profile);
});
