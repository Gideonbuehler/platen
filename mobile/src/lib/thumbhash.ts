import type { ImageSource } from 'expo-image';

/**
 * A photo's blurred stand-in while its real image loads: the ThumbHash the
 * server made from its thumbnail (server src/lib/thumbhash.ts), which
 * expo-image decodes on the phone in a millisecond or two.
 *
 * None when the image comes from the phone's own file, which is there at
 * once, and none when the server has not made one yet (older servers, or a
 * thumbnail still being made).
 *
 * Where a native image view is reused for another photo (the grid's recycled
 * tiles), draw this as an Image of its own under the photo, with the same
 * `recyclingKey`, rather than as the photo's `placeholder`. On iOS expo-image
 * keeps the last placeholder it decoded and draws it again the moment a
 * recycled view is cleared, so the tile would show the previous photo's blur
 * until the new one decodes, or for the whole download if the new photo has
 * none. A source, unlike a placeholder, is cleared with the view.
 */
export function thumbhashSource(hash: string | null | undefined, fromPhone = false): ImageSource | undefined {
  if (fromPhone || !hash) return undefined;
  return { thumbhash: hash };
}
