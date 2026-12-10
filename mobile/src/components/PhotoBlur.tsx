import { Image, type ImageSource } from 'expo-image';
import { fitRect } from '../lib/flightMath';

/**
 * A photo's blurred colours (its ThumbHash, from lib/thumbhash), drawn in a
 * full-screen frame exactly where the photo will sit, for the viewer to show
 * until the photo itself has drawn on top.
 *
 * Fitted by the photo's own aspect and covering that rect, rather than drawn
 * `contain` across the frame: a ThumbHash keeps the shape only roughly, so it
 * would come out a little too wide or too tall and the photo would jump.
 */
export function PhotoBlur({
  source,
  aspect,
  width,
  height,
}: {
  source: ImageSource | undefined;
  /** Width over height of the photo. */
  aspect: number;
  /** The frame the photo is drawn into with `contain`. */
  width: number;
  height: number;
}) {
  if (!source) return null;
  const rect = fitRect(aspect, width, height);
  return (
    <Image
      source={source}
      style={{ position: 'absolute', left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      contentFit="cover"
      cachePolicy="memory"
    />
  );
}
