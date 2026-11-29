import { FlexWidget, TextWidget } from 'react-native-android-widget';
import { relativeTime } from '../pick';
import type { WidgetSnapshot } from '../snapshot';

/** Backup progress at a glance. Tapping opens the Backup screen. */

const SURFACE = '#141418';
const TRACK = '#2d2d36';
const ACCENT = '#8b7cf6';
const TEXT = '#f4f4f6';
const MUTED = '#a1a1ad';
const WARNING = '#f0b44c';

export function BackupWidget({ snapshot, width }: { snapshot: WidgetSnapshot; width: number }) {
  const backup = snapshot.backup;

  let headline = 'Sign in to Platen';
  let detail = 'Then turn on automatic backup.';
  let percent = 0;
  let detailColor: `#${string}` = MUTED;

  if (snapshot.signedIn && backup) {
    percent = backup.percent;
    headline = backup.headline;
    if (!backup.enabled) {
      detail = 'Automatic backup is off';
      detailColor = WARNING;
    } else if (backup.waitingFor && backup.pending > 0) {
      detail = backup.waitingFor;
      detailColor = WARNING;
    } else {
      detail = `Last backup ${relativeTime(backup.lastRun, new Date()).toLowerCase()}`;
    }
  }

  // The bar is two blocks side by side; the library has no progress view.
  const barWidth = Math.max(40, width - 32);
  const filled = Math.round((barWidth * Math.min(100, Math.max(0, percent))) / 100);

  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: snapshot.signedIn ? 'platen://backup' : 'platen://' }}
      style={{
        height: 'match_parent',
        width: 'match_parent',
        justifyContent: 'center',
        padding: 16,
        borderRadius: 22,
        backgroundColor: SURFACE,
      }}
    >
      <FlexWidget style={{ width: 'match_parent', flexDirection: 'row', alignItems: 'center' }}>
        <TextWidget
          text={headline}
          maxLines={1}
          truncate="END"
          style={{ fontSize: 15, fontWeight: '700', color: TEXT }}
        />
        <FlexWidget style={{ flex: 1 }} />
        {snapshot.signedIn && backup ? (
          <TextWidget text={`${percent}%`} style={{ fontSize: 15, fontWeight: '700', color: ACCENT }} />
        ) : (
          <FlexWidget />
        )}
      </FlexWidget>

      <FlexWidget
        style={{
          flexDirection: 'row',
          width: barWidth,
          height: 6,
          marginTop: 10,
          marginBottom: 10,
          borderRadius: 3,
          backgroundColor: TRACK,
          overflow: 'hidden',
        }}
      >
        <FlexWidget style={{ width: filled, height: 6, borderRadius: 3, backgroundColor: ACCENT }} />
      </FlexWidget>

      <TextWidget
        text={detail}
        maxLines={1}
        truncate="END"
        style={{ fontSize: 12, color: detailColor }}
      />
    </FlexWidget>
  );
}
