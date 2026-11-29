import { FlexWidget, TextWidget } from 'react-native-android-widget';
import type { WidgetSnapshot } from '../snapshot';
import { CoverImage } from './Cover';

/** Your four newest photos in a strip. Tapping one opens it. */

const RADIUS = 22;
const PADDING = 8;
const GAP = 6;
const COUNT = 4;

export function RecentWidget({
  snapshot,
  width,
  height,
}: {
  snapshot: WidgetSnapshot;
  width: number;
  height: number;
}) {
  const recent = snapshot.recent.slice(0, COUNT);

  if (!snapshot.signedIn || recent.length === 0) {
    return (
      <FlexWidget
        clickAction="OPEN_APP"
        style={{
          height: 'match_parent',
          width: 'match_parent',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: RADIUS,
          backgroundColor: '#141418',
        }}
      >
        <TextWidget
          text={snapshot.signedIn ? 'No photos yet' : 'Sign in to Platen'}
          style={{ fontSize: 14, fontWeight: '600', color: '#a1a1ad' }}
        />
      </FlexWidget>
    );
  }

  const cellWidth = Math.floor((width - PADDING * 2 - GAP * (COUNT - 1)) / COUNT);
  const cellHeight = Math.max(40, height - PADDING * 2);

  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        flexDirection: 'row',
        alignItems: 'center',
        flexGap: GAP,
        padding: PADDING,
        borderRadius: RADIUS,
        backgroundColor: '#141418',
      }}
    >
      {recent.map((photo) => (
        <CoverImage
          key={photo.assetId}
          image={photo}
          width={cellWidth}
          height={cellHeight}
          radius={14}
          uri={`platen://photo/${photo.assetId}`}
        />
      ))}
    </FlexWidget>
  );
}
