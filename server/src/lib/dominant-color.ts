/**
 * The colour a photo is mostly made of, for the phone's viewer to tint its
 * background and accent with.
 *
 * sharp's `stats().dominant` sorts every pixel into a 16 × 16 × 16 grid of
 * colour boxes and gives the middle of the fullest one. Measured on the grid
 * thumbnail, like the fingerprint, so it is cheap and every photo is measured
 * after the same resizing.
 *
 * Stored as it comes, greys included: deciding that a photo is too grey to
 * tint by, and how dark the tint is, is the viewer's business (mobile
 * src/lib/ambient.ts).
 *
 * Pure apart from dominantColorFile, so the formatting can be unit-tested.
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

function channel(value: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(Number.isFinite(value) ? value : 0)));
  return clamped.toString(16).padStart(2, '0');
}

/** '#rrggbb', lower case, from 0–255 channels (rounded and clamped). */
export function toHexColor({ r, g, b }: Rgb): string {
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** The dominant colour of an image file (the grid thumbnail, normally). */
export async function dominantColorFile(path: string): Promise<string> {
  const sharp = (await import('sharp')).default;
  const { dominant } = await sharp(path, { failOn: 'none' }).stats();
  return toHexColor(dominant);
}
