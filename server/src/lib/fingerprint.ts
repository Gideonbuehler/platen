/**
 * Picture fingerprints, for finding copies: the same picture saved twice in
 * different files, so that the checksum that catches byte-identical uploads
 * misses it. A photo sent back through a messaging app, re-saved by an
 * editor, exported smaller, or stripped of its metadata.
 *
 * The fingerprint is a difference hash of the grid thumbnail at 32×32 (always
 * the thumbnail, so every photo is measured after the same resizing): one
 * bit per neighbouring pair of cells, set where the left one is clearly
 * brighter. Re-compressing or resizing a picture leaves almost every bit as
 * it was; a different moment (a burst, a retake, the next screenshot) changes
 * many. Cells that are nearly equal count as equal, so a flat sky or a white
 * page does not flicker between copies.
 *
 * Pure apart from fingerprintFile, so the grouping can be unit-tested.
 */

export const FINGERPRINT_SIDE = 32;
export const FINGERPRINT_BYTES = (FINGERPRINT_SIDE * FINGERPRINT_SIDE) / 8;
/** Brightness steps (of 255) between neighbours that still count as equal. */
const DEAD_ZONE = 5;
/**
 * The most bits two copies may differ by, of 1024. Thumbnails of a picture
 * and of a smaller, harder-compressed copy of it differ by a few at most; a
 * different moment of the same scene, by dozens.
 */
export const COPY_MAX_DISTANCE = 10;
/** Copies have the same shape; this much difference is rounding in the dimensions. */
const ASPECT_TOLERANCE = 0.02;

/** A fingerprint from (SIDE + 1) × SIDE greyscale pixels, row by row. */
export function fingerprintFromPixels(pixels: Uint8Array | Buffer): Buffer {
  const width = FINGERPRINT_SIDE + 1;
  if (pixels.length < width * FINGERPRINT_SIDE) throw new Error('Too few pixels for a fingerprint');
  const out = Buffer.alloc(FINGERPRINT_BYTES);
  let bit = 0;
  for (let y = 0; y < FINGERPRINT_SIDE; y++) {
    for (let x = 0; x < FINGERPRINT_SIDE; x++) {
      const left = pixels[y * width + x]!;
      const right = pixels[y * width + x + 1]!;
      if (left - right > DEAD_ZONE) out[bit >> 3]! |= 1 << (bit & 7);
      bit++;
    }
  }
  return out;
}

/** The fingerprint of an image file (the grid thumbnail, normally). */
export async function fingerprintFile(path: string): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  const pixels = await sharp(path, { failOn: 'none' })
    .greyscale()
    .resize(FINGERPRINT_SIDE + 1, FINGERPRINT_SIDE, { fit: 'fill', kernel: 'mitchell' })
    .raw()
    .toBuffer();
  return fingerprintFromPixels(pixels);
}

const BIT_COUNT = new Uint8Array(256).map((_, n) => {
  let count = 0;
  for (let v = n; v; v >>= 1) count += v & 1;
  return count;
});

/** How many bits two fingerprints differ by. */
export function distance(a: Uint8Array, b: Uint8Array): number {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += BIT_COUNT[a[i]! ^ b[i]!]!;
  return total;
}

export interface Fingerprinted {
  id: string;
  fingerprint: Uint8Array;
  width: number | null;
  height: number | null;
  type: 'image' | 'video';
  durationMs: number | null;
}

/**
 * Bands of the fingerprint used to find candidates without comparing every
 * pair: two copies differ by at most COPY_MAX_DISTANCE bits, so with more
 * bands than that, at least one band of theirs is identical.
 */
const BANDS = 32;
const BAND_BYTES = FINGERPRINT_BYTES / BANDS;
/**
 * A band shared by this many photos says little (an all-flat band, from a
 * dark corner or a clear sky): it is skipped, and copies are found through
 * their other bands instead.
 */
const CROWDED_BAND = 64;

function sameShape(a: Fingerprinted, b: Fingerprinted): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'video' && Math.abs((a.durationMs ?? 0) - (b.durationMs ?? 0)) > 1000) return false;
  if (!a.width || !a.height || !b.width || !b.height) return true;
  const ratio = a.width / a.height / (b.width / b.height);
  return Math.abs(1 - ratio) <= ASPECT_TOLERANCE;
}

/** Groups of copies, by id; photos with no copy are left out. */
export function groupCopies(items: readonly Fingerprinted[], maxDistance = COPY_MAX_DISTANCE): string[][] {
  const usable = items.filter((item) => item.fingerprint.length === FINGERPRINT_BYTES);

  const parent = usable.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };

  const compared = new Set<number>();
  for (let band = 0; band < BANDS; band++) {
    const buckets = new Map<string, number[]>();
    for (let i = 0; i < usable.length; i++) {
      const key = Buffer.from(usable[i]!.fingerprint.subarray(band * BAND_BYTES, (band + 1) * BAND_BYTES)).toString('hex');
      const bucket = buckets.get(key);
      if (bucket) bucket.push(i);
      else buckets.set(key, [i]);
    }
    for (const bucket of buckets.values()) {
      if (bucket.length < 2 || bucket.length > CROWDED_BAND) continue;
      for (let x = 0; x < bucket.length; x++) {
        for (let y = x + 1; y < bucket.length; y++) {
          const a = bucket[x]!;
          const b = bucket[y]!;
          const pair = a * usable.length + b;
          if (compared.has(pair)) continue;
          compared.add(pair);
          if (root(a) === root(b)) continue;
          const first = usable[a]!;
          const second = usable[b]!;
          if (sameShape(first, second) && distance(first.fingerprint, second.fingerprint) <= maxDistance) {
            parent[root(b)] = root(a);
          }
        }
      }
    }
  }

  const groups = new Map<number, string[]>();
  usable.forEach((item, i) => {
    const r = root(i);
    const group = groups.get(r);
    if (group) group.push(item.id);
    else groups.set(r, [item.id]);
  });
  return [...groups.values()].filter((group) => group.length > 1);
}
