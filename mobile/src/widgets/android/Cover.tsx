import { FlexWidget, ImageWidget } from 'react-native-android-widget';
import type { WidgetThumb } from '../snapshot';

/**
 * One image filling a cell without stretching: drawn at "cover" size and
 * clipped by its cell, since the widget library stretches an image to
 * whatever size it is given.
 *
 * The image needs an explicit width and height too. Without them the library
 * makes it "wrap content", Android measures it no bigger than its cell, and
 * the default fit-centre scaling shrinks the cover-sized picture back inside,
 * leaving bars at the edges.
 *
 * Eight-digit colours in these widgets are CSS order, #RRGGBBAA.
 */
export function CoverImage({
  image,
  width,
  height,
  radius = 0,
  uri,
}: {
  image: Pick<WidgetThumb, 'base64' | 'width' | 'height'>;
  width: number;
  height: number;
  radius?: number;
  /** Opened when the cell is tapped. */
  uri?: string;
}) {
  const aspect = image.width / Math.max(1, image.height);
  const coverWidth = Math.ceil(Math.max(width, height * aspect));
  const coverHeight = Math.ceil(Math.max(height, width / aspect));
  return (
    <FlexWidget
      {...(uri ? { clickAction: 'OPEN_URI', clickActionData: { uri } } : {})}
      style={{
        width,
        height,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        borderRadius: radius,
        backgroundColor: '#1c1c22',
      }}
    >
      <ImageWidget
        image={`data:image/jpeg;base64,${image.base64}`}
        imageWidth={coverWidth}
        imageHeight={coverHeight}
        style={{ width: coverWidth, height: coverHeight }}
      />
    </FlexWidget>
  );
}

export const PLACEHOLDER_GRADIENT = {
  from: '#a99dff',
  to: '#6a57e8',
  orientation: 'TL_BR',
} as const;
