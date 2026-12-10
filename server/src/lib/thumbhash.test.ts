import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { thumbHashToApproximateAspectRatio, thumbHashToAverageRGBA, thumbHashToRGBA } from 'thumbhash';
import { THUMBHASH_MAX_SIDE, thumbHashFile, thumbHashFromRgba } from './thumbhash.js';

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function decode(hash: string): Uint8Array {
  return new Uint8Array(Buffer.from(hash, 'base64'));
}

/** Solid RGBA pixels of one colour. */
function solid(width: number, height: number, [r, g, b, a]: [number, number, number, number]): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  for (let at = 0; at < pixels.length; at += 4) pixels.set([r, g, b, a], at);
  return pixels;
}

describe('thumbHashFromRgba', () => {
  it('encodes to short, padded standard base64', () => {
    const hash = thumbHashFromRgba(8, 8, solid(8, 8, [200, 40, 40, 255]));
    assert.match(hash, BASE64);
    assert.equal(hash.length % 4, 0);
    assert.ok(hash.length <= 40, `length ${hash.length}`);
  });

  it('keeps the colour of what it encodes', () => {
    const average = thumbHashToAverageRGBA(decode(thumbHashFromRgba(16, 16, solid(16, 16, [200, 40, 40, 255]))));
    assert.ok(Math.abs(average.r * 255 - 200) <= 8, `red ${average.r * 255}`);
    assert.ok(Math.abs(average.g * 255 - 40) <= 8, `green ${average.g * 255}`);
    assert.ok(Math.abs(average.b * 255 - 40) <= 8, `blue ${average.b * 255}`);
    assert.equal(average.a, 1);
  });

  it('refuses images bigger than ThumbHash takes', () => {
    const side = THUMBHASH_MAX_SIDE + 1;
    assert.throws(() => thumbHashFromRgba(side, 10, solid(side, 10, [0, 0, 0, 255])));
  });
});

describe('thumbHashFile', () => {
  let dir: string;
  before(async () => {
    // libvips keeps recently read files open, which Windows will not delete.
    sharp.cache(false);
    dir = await mkdtemp(join(tmpdir(), 'thumbhash-'));
  });
  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('hashes a thumbnail bigger than 100 px, keeping its shape and colours', async () => {
    // A landscape thumbnail: deep teal on the left half, orange on the right.
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">
        <rect width="200" height="200" fill="#1a7f86"/>
        <rect x="200" width="200" height="200" fill="#f08a24"/>
      </svg>`;
    const path = join(dir, 'thumb.webp');
    await sharp(Buffer.from(svg)).webp({ quality: 80 }).toFile(path);

    const hash = await thumbHashFile(path);
    assert.match(hash, BASE64);

    const bytes = decode(hash);
    // ThumbHash keeps the shape coarsely (2:1 comes back as 7:4), but landscape.
    const ratio = thumbHashToApproximateAspectRatio(bytes);
    assert.ok(ratio >= 1.5 && ratio <= 2, `aspect ${ratio}`);

    // The decoded preview is teal-ish on the left and orange-ish on the right.
    const { w, h, rgba } = thumbHashToRGBA(bytes);
    const pixel = (x: number, y: number) => {
      const at = (y * w + x) * 4;
      return { r: rgba[at]!, g: rgba[at + 1]!, b: rgba[at + 2]! };
    };
    const left = pixel(Math.floor(w * 0.15), Math.floor(h / 2));
    const right = pixel(Math.floor(w * 0.85), Math.floor(h / 2));
    assert.ok(left.b > left.r, `left ${JSON.stringify(left)}`);
    assert.ok(right.r > right.b, `right ${JSON.stringify(right)}`);
  });

  it('copes with a thumbnail that has no alpha channel', async () => {
    const path = join(dir, 'opaque.jpg');
    await sharp({ create: { width: 120, height: 160, channels: 3, background: '#336699' } })
      .jpeg()
      .toFile(path);

    const bytes = decode(await thumbHashFile(path));
    const average = thumbHashToAverageRGBA(bytes);
    assert.equal(average.a, 1);
    assert.ok(Math.abs(average.b * 255 - 0x99) <= 10, `blue ${average.b * 255}`);
    const ratio = thumbHashToApproximateAspectRatio(bytes);
    assert.ok(Math.abs(ratio - 0.75) < 0.15, `aspect ${ratio}`);
  });

  it('fails on a file that is not an image', async () => {
    await assert.rejects(thumbHashFile(join(dir, 'missing.webp')));
  });
});
