import { FlexWidget, OverlapWidget, TextWidget } from 'react-native-android-widget';
import type { WidgetSnapshot, WidgetThumb } from '../snapshot';
import { CoverImage, PLACEHOLDER_GRADIENT } from './Cover';

/**
 * A collage of up to four photos from this day in past years (else
 * favourites, else recent), with how long ago across the bottom. Tapping a
 * photo opens it.
 */

const RADIUS = 22;
const GAP = 3;

export function MemoriesWidget({
  snapshot,
  width,
  height,
}: {
  snapshot: WidgetSnapshot;
  width: number;
  height: number;
}) {
  const collage = snapshot.collage;
  const photos = collage?.photos ?? [];

  if (!snapshot.signedIn || photos.length === 0) {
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
          backgroundGradient: PLACEHOLDER_GRADIENT,
        }}
      >
        <TextWidget
          text={snapshot.signedIn ? 'Open Platen to fill your memories' : 'Sign in to Platen'}
          style={{ fontSize: 14, fontWeight: '600', color: '#ffffff', textAlign: 'center' }}
        />
      </FlexWidget>
    );
  }

  // Four in a 2x2 grid; two or three side by side; one filling the widget.
  const shown = photos.length >= 4 ? photos.slice(0, 4) : photos.slice(0, 3);
  const grid = shown.length === 4;
  const columns = grid ? 2 : shown.length;
  const rows = grid ? 2 : 1;
  const cellWidth = Math.floor((width - GAP * (columns - 1)) / columns);
  const cellHeight = Math.floor((height - GAP * (rows - 1)) / rows);

  const row = (items: WidgetThumb[]) => (
    <FlexWidget style={{ flexDirection: 'row', flexGap: GAP }}>
      {items.map((photo) => (
        <CoverImage
          key={photo.assetId}
          image={photo}
          width={cellWidth}
          height={cellHeight}
          uri={`platen://photo/${photo.assetId}`}
        />
      ))}
    </FlexWidget>
  );

  return (
    <OverlapWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        borderRadius: RADIUS,
        overflow: 'hidden',
        backgroundColor: '#141418',
      }}
    >
      <FlexWidget style={{ flexDirection: 'column', flexGap: GAP }}>
        {grid ? row(shown.slice(0, 2)) : row(shown)}
        {grid ? row(shown.slice(2, 4)) : <FlexWidget />}
      </FlexWidget>

      {/* The caption strip only: the photos above it stay tappable. */}
      <FlexWidget
        style={{
          height: 'match_parent',
          width: 'match_parent',
          justifyContent: 'flex-end',
        }}
      >
        <FlexWidget
          clickAction="OPEN_APP"
          style={{
            width: 'match_parent',
            paddingHorizontal: 14,
            paddingTop: 18,
            paddingBottom: 12,
            backgroundGradient: { from: '#00000000', to: '#0000008c', orientation: 'TOP_BOTTOM' },
          }}
        >
          <TextWidget
            text={collage?.title ?? ''}
            maxLines={1}
            truncate="END"
            style={{ fontSize: 15, fontWeight: '700', color: '#ffffff' }}
          />
        </FlexWidget>
      </FlexWidget>
    </OverlapWidget>
  );
}
