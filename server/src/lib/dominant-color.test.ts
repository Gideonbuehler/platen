import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { dominantColorFile, toHexColor } from './dominant-color.js';

describe('toHexColor', () => {
  it('writes six lower-case hex digits', () => {
    assert.equal(toHexColor({ r: 255, g: 0, b: 171 }), '#ff00ab');
    assert.equal(toHexColor({ r: 8, g: 8, b: 8 }), '#080808');
  });

  it('rounds and clamps what it is given', () => {
    assert.equal(toHexColor({ r: 300, g: -4, b: 127.6 }), '#ff0080');
    assert.equal(toHexColor({ r: Number.NaN, g: 0, b: 0 }), '#000000');
  });
});

describe('dominantColorFile', () => {
  let dir: string;
  before(async () => {
    // libvips keeps recently read files open, which Windows will not delete.
    sharp.cache(false);
    dir = await mkdtemp(join(tmpdir(), 'dominant-'));
  });
  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('finds the colour most of a thumbnail is', async () => {
    // Mostly a deep teal, with a smaller orange sun: teal wins.
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
        <rect width="400" height="300" fill="#1a7f86"/>
        <circle cx="300" cy="90" r="60" fill="#f08a24"/>
      </svg>`;
    const path = join(dir, 'thumb.webp');
    await sharp(Buffer.from(svg)).webp({ quality: 80 }).toFile(path);

    const hex = await dominantColorFile(path);
    assert.match(hex, /^#[0-9a-f]{6}$/);
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
    // The middle of sharp's 16-step box around #1a7f86, give or take a box.
    assert.ok(Math.abs(r - 0x1a) <= 16, `red ${r}`);
    assert.ok(Math.abs(g - 0x7f) <= 16, `green ${g}`);
    assert.ok(Math.abs(b - 0x86) <= 16, `blue ${b}`);
  });
});
