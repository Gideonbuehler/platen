/**
 * A ThumbHash of a photo: about 25 bytes that the apps decode into a blurred
 * preview of it, shown while the real thumbnail downloads. See
 * https://evanw.github.io/thumbhash/.
 *
 * Made from the grid thumbnail, like the fingerprint and the dominant colour,
 * so it is cheap and every photo goes through the same resizing. ThumbHash
 * takes images no bigger than 100 × 100, so the thumbnail is shrunk to fit
 * inside that first; the hash keeps the aspect ratio.
 *
 * Stored as standard base64, which is what expo-image's `placeholder={{ thumbhash }}`
 * and the web's decoder expect.
 *
 * Pure apart from thumbHashFile, so the encoding can be unit-tested.
 */
import { rgbaToThumbHash } from 'thumbhash';

/** ThumbHash only encodes images up to this many pixels on either side. */
export const THUMBHASH_MAX_SIDE = 100;

/** Base64 ThumbHash of raw RGBA pixels (four bytes a pixel, row by row). */
export function thumbHashFromRgba(width: number, height: number, rgba: ArrayLike<number>): string {
  return Buffer.from(rgbaToThumbHash(width, height, rgba)).toString('base64');
}

/** Base64 ThumbHash of an image file (the grid thumbnail, normally). */
export async function thumbHashFile(path: string): Promise<string> {
  const sharp = (await import('sharp')).default;
  const { data, info } = await sharp(path, { failOn: 'none' })
    .resize(THUMBHASH_MAX_SIDE, THUMBHASH_MAX_SIDE, { fit: 'inside' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return thumbHashFromRgba(info.width, info.height, data);
}
