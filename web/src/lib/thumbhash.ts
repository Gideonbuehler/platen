import { thumbHashToDataURL } from 'thumbhash';

/**
 * A photo's blurred colours as an image URL, from the base64 ThumbHash the
 * server made from its thumbnail (server src/lib/thumbhash.ts). Drawn behind
 * a grid tile until its thumbnail has loaded. Undefined when there is none,
 * or it will not decode.
 */
export function thumbhashDataUrl(hash: string | null | undefined): string | undefined {
  if (!hash) return undefined;
  try {
    const bytes = Uint8Array.from(atob(hash), (char) => char.charCodeAt(0));
    return thumbHashToDataURL(bytes);
  } catch {
    return undefined;
  }
}
