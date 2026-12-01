import { FlexWidget, ImageWidget, OverlapWidget, TextWidget } from 'react-native-android-widget';
import type { WidgetPhoto, WidgetSnapshot } from '../snapshot';

/**
 * Home-screen photo: "on this day", else a favourite. Tapping opens it.
 *
 * The image is drawn at "cover" size and clipped by its parent, because the
 * widget library stretches an image to whatever size it is given; sizing it
 * to the widget directly would squash every photo that is not the widget's
 * shape.
 */

// Eight-digit colours here are CSS order, #RRGGBBAA: the library converts them.
const RADIUS = 22;
const BACKGROUND = '#141418';

export function PhotoWidget({
  snapshot,
  photo: chosen,
  showCaption = true,
  width,
  height,
}: {
  snapshot: WidgetSnapshot;
  /** This widget's photo, when it shows a person or group; else on this day. */
  photo?: WidgetPhoto | null;
  /** The name and date across the bottom; off shows the photo alone. */
  showCaption?: boolean;
  width: number;
  height: number;
}) {
  const photo = chosen === undefined ? snapshot.photo : chosen;

  if (!snapshot.signedIn || !photo) {
    return (
      <FlexWidget
        clickAction="OPEN_APP"
        style={{
          height: 'match_parent',
          width: 'match_parent',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
          borderRadius: RADIUS,
          backgroundGradient: { from: '#a99dff', to: '#6a57e8', orientation: 'TL_BR' },
        }}
      >
        <TextWidget
          text={snapshot.signedIn ? 'Open Platen to pick a photo' : 'Sign in to Platen'}
          style={{ fontSize: 14, fontWeight: '600', color: '#ffffff', textAlign: 'center' }}
        />
      </FlexWidget>
    );
  }

  const aspect = photo.width / Math.max(1, photo.height);
  const coverWidth = Math.ceil(Math.max(width, height * aspect));
  const coverHeight = Math.ceil(Math.max(height, width / aspect));

  return (
    <OverlapWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: `platen://photo/${photo.assetId}` }}
      style={{
        height: 'match_parent',
        width: 'match_parent',
        borderRadius: RADIUS,
        backgroundColor: BACKGROUND,
        overflow: 'hidden',
      }}
    >
      <FlexWidget
        style={{
          height: 'match_parent',
          width: 'match_parent',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        {/* An explicit size, or the library shrinks it to fit and leaves bars
            at the edges; see Cover.tsx. */}
        <ImageWidget
          image={`data:image/jpeg;base64,${photo.base64}`}
          imageWidth={coverWidth}
          imageHeight={coverHeight}
          style={{ width: coverWidth, height: coverHeight }}
        />
      </FlexWidget>

      {showCaption && (
        <FlexWidget
          style={{
            height: 'match_parent',
            width: 'match_parent',
            justifyContent: 'flex-end',
            paddingHorizontal: 14,
            paddingBottom: 12,
            backgroundGradient: { from: '#00000000', to: '#000000a6', orientation: 'TOP_BOTTOM' },
          }}
        >
          <TextWidget
            text={photo.title}
            maxLines={1}
            truncate="END"
            style={{ fontSize: 15, fontWeight: '700', color: '#ffffff' }}
          />
          <TextWidget
            text={photo.subtitle}
            maxLines={1}
            truncate="END"
            style={{ fontSize: 12, color: '#ffffffe6' }}
          />
        </FlexWidget>
      )}
    </OverlapWidget>
  );
}
