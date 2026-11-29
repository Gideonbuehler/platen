import { FlexWidget, TextWidget } from 'react-native-android-widget';
import { formatBytes } from '../pick';
import type { WidgetSnapshot } from '../snapshot';

/** Library totals: photos, videos, people and space used. Tapping opens Library. */

const SURFACE = '#141418';
const ACCENT = '#8b7cf6';
const TEXT = '#f4f4f6';
const MUTED = '#a1a1ad';

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', width: 'match_parent' }}>
      <TextWidget text={value} maxLines={1} style={{ fontSize: 17, fontWeight: '700', color: TEXT }} />
      <TextWidget text={` ${label}`} maxLines={1} style={{ fontSize: 13, color: MUTED }} />
    </FlexWidget>
  );
}

export function StatsWidget({ snapshot }: { snapshot: WidgetSnapshot; width: number }) {
  const stats = snapshot.stats;
  const signedIn = snapshot.signedIn;

  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: signedIn ? 'platen://library' : 'platen://' }}
      style={{
        height: 'match_parent',
        width: 'match_parent',
        justifyContent: 'center',
        flexGap: 6,
        padding: 16,
        borderRadius: 22,
        backgroundColor: SURFACE,
      }}
    >
      <TextWidget text="Platen" style={{ fontSize: 13, fontWeight: '700', color: ACCENT }} />
      {signedIn && stats ? (
        <Stat value={stats.photos.toLocaleString()} label={stats.photos === 1 ? 'photo' : 'photos'} />
      ) : (
        <TextWidget
          text={signedIn ? 'Open Platen to load your library' : 'Sign in to Platen'}
          style={{ fontSize: 13, color: MUTED }}
        />
      )}
      {signedIn && stats ? (
        <Stat value={stats.videos.toLocaleString()} label={stats.videos === 1 ? 'video' : 'videos'} />
      ) : (
        <FlexWidget />
      )}
      {signedIn && stats && stats.people !== null && stats.people > 0 ? (
        <Stat value={stats.people.toLocaleString()} label={stats.people === 1 ? 'person' : 'people'} />
      ) : (
        <FlexWidget />
      )}
      {signedIn && stats ? <Stat value={formatBytes(stats.usageBytes)} label="used" /> : <FlexWidget />}
    </FlexWidget>
  );
}
