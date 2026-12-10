import { strict as assert } from 'node:assert';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { COPY_MAX_DISTANCE, distance, fingerprintFile, groupCopies, type Fingerprinted } from './fingerprint.js';

let dir: string;
before(async () => {
  // libvips keeps recently read files open, which Windows will not delete.
  sharp.cache(false);
  dir = await mkdtemp(join(tmpdir(), 'fingerprint-'));
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A picture: a sky, a sun and some hills, with the sun where it is asked to be. */
const scene = (sunX: number, hill = '#3a7d44') => `
  <svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">
    <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2b6cb0"/><stop offset="1" stop-color="#bee3f8"/>
    </linearGradient></defs>
    <rect width="1200" height="900" fill="url(#sky)"/>
    <circle cx="${sunX}" cy="220" r="110" fill="#f6e05e"/>
    <path d="M0 650 Q 300 450 600 640 T 1200 600 V 900 H 0 Z" fill="${hill}"/>
    <rect x="820" y="520" width="140" height="160" fill="#744210"/>
  </svg>`;

/** Saves the picture as `edit` makes it, then its grid thumbnail as the server would. */
async function save(name: string, svg: string, edit: (image: sharp.Sharp) => sharp.Sharp): Promise<string> {
  const file = await edit(sharp(Buffer.from(svg))).toBuffer();
  const path = join(dir, `${name}.thumb.webp`);
  await writeFile(path, await sharp(file).resize(320, 320, { fit: 'inside' }).webp({ quality: 80 }).toBuffer());
  return path;
}

describe('fingerprints', () => {
  it('stay put when a picture is re-saved smaller and more compressed', async () => {
    const original = await save('a.jpg', scene(300), (image) => image.jpeg({ quality: 95 }));
    const copy = await save('b.jpg', scene(300), (image) => image.resize(600).jpeg({ quality: 35 }));
    const png = await save('c.png', scene(300), (image) => image.resize(900).png());
    const [a, b, c] = await Promise.all([original, copy, png].map(fingerprintFile));
    assert.ok(distance(a!, b!) <= COPY_MAX_DISTANCE / 2, `copy differs by ${distance(a!, b!)}`);
    assert.ok(distance(a!, c!) <= COPY_MAX_DISTANCE / 2, `PNG copy differs by ${distance(a!, c!)}`);
  });

  it('move a long way for a different moment of the same scene', async () => {
    const first = await fingerprintFile(await save('d.jpg', scene(300), (image) => image.jpeg()));
    const later = await fingerprintFile(await save('e.jpg', scene(420), (image) => image.jpeg()));
    assert.ok(distance(first, later) > COPY_MAX_DISTANCE * 3, `only ${distance(first, later)} apart`);
  });
});

describe('groupCopies', () => {
  const item = (id: string, fingerprint: Uint8Array, extra: Partial<Fingerprinted> = {}): Fingerprinted => ({
    id,
    fingerprint,
    width: 4000,
    height: 3000,
    type: 'image',
    durationMs: null,
    ...extra,
  });
  const random = () => Uint8Array.from({ length: 128 }, () => Math.floor(Math.random() * 256));
  const flip = (source: Uint8Array, bits: number) => {
    const out = Uint8Array.from(source);
    for (let i = 0; i < bits; i++) out[i * 7]! ^= 1 << (i % 8);
    return out;
  };

  it('groups copies a few bits apart and leaves different pictures out', () => {
    const base = random();
    const groups = groupCopies([
      item('original', base),
      item('resaved', flip(base, 4)),
      item('exported', flip(base, 8), { width: 2000, height: 1500 }),
      item('other', random()),
    ]);
    assert.deepEqual(
      groups.map((group) => group.sort()),
      [['exported', 'original', 'resaved']],
    );
  });

  it('does not group a crop or a video with a photo, however alike', () => {
    const base = random();
    assert.deepEqual(groupCopies([item('photo', base), item('square', base, { width: 3000, height: 3000 })]), []);
    assert.deepEqual(groupCopies([item('photo', base), item('clip', base, { type: 'video', durationMs: 4000 })]), []);
  });

  it('keeps videos of different lengths apart', () => {
    const base = random();
    const video = (id: string, durationMs: number) => item(id, base, { type: 'video', durationMs });
    assert.deepEqual(groupCopies([video('a', 10_000), video('b', 10_400), video('c', 30_000)]).map((g) => g.sort()), [['a', 'b']]);
  });
});
