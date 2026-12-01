import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import {
  BACKUP_WIDGET,
  MEMORIES_WIDGET,
  PHOTO_WIDGET,
  readSnapshot,
  RECENT_WIDGET,
  STATS_WIDGET,
} from '../snapshot';
import { BackupWidget } from './BackupWidget';
import { MemoriesWidget } from './MemoriesWidget';
import { PhotoWidget } from './PhotoWidget';
import { RecentWidget } from './RecentWidget';
import { StatsWidget } from './StatsWidget';
import { optionsFor } from '../options';
import { showPhotoFlipper } from '../../lib/nativeMedia';
import {
  flipperFor,
  forgetWidget,
  photoForWidget,
  readRotations,
  readWidgetOptions,
  readWidgetSources,
} from '../sources';

/**
 * Android calls this, in a headless JS task, when a widget is added, resized
 * or due for its periodic update. It only redraws what the app last saved:
 * fetching from the server here would need the app's session, and a widget
 * that silently fails to sign in is worse than one that is a little stale.
 * Taps are handled by the widgets' own OPEN_URI actions.
 */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps): Promise<void> {
  const { widgetAction, widgetInfo, renderWidget } = props;
  if (widgetAction === 'WIDGET_DELETED') {
    await forgetWidget(widgetInfo.widgetId).catch(() => {});
    return;
  }
  if (widgetAction === 'WIDGET_CLICK') return;

  const snapshot = await readSnapshot();
  // Some launchers report 0x0 until the widget is first resized; draw at the
  // default cell size rather than as an empty bitmap.
  const width = widgetInfo.width > 0 ? widgetInfo.width : 160;
  const height = widgetInfo.height > 0 ? widgetInfo.height : 160;
  if (widgetInfo.widgetName === PHOTO_WIDGET) {
    // A widget set to a person or group moves to its next photo once its
    // interval has passed, from the photos the app last saved for it.
    const [sources, options] = await Promise.all([readWidgetSources(), readWidgetOptions()]);
    const rotations = await readRotations(sources);
    // A fast interval: the home screen flips through the photos itself.
    const flipper = flipperFor(widgetInfo.widgetId, sources, options, rotations);
    if (flipper) {
      await showPhotoFlipper(widgetInfo.widgetId, flipper.photos, flipper.everyMs, flipper.showCaption, width, height);
      return;
    }
    const photo = photoForWidget(widgetInfo.widgetId, snapshot, sources, rotations, Date.now(), options);
    const { showCaption } = optionsFor(widgetInfo.widgetId, options);
    renderWidget(
      <PhotoWidget snapshot={snapshot} photo={photo} showCaption={showCaption} width={width} height={height} />,
    );
  } else if (widgetInfo.widgetName === MEMORIES_WIDGET) {
    renderWidget(<MemoriesWidget snapshot={snapshot} width={widgetInfo.width || 250} height={widgetInfo.height || 160} />);
  } else if (widgetInfo.widgetName === RECENT_WIDGET) {
    renderWidget(<RecentWidget snapshot={snapshot} width={widgetInfo.width || 250} height={widgetInfo.height || 90} />);
  } else if (widgetInfo.widgetName === STATS_WIDGET) {
    renderWidget(<StatsWidget snapshot={snapshot} width={widgetInfo.width || 160} />);
  } else if (widgetInfo.widgetName === BACKUP_WIDGET) {
    renderWidget(<BackupWidget snapshot={snapshot} width={widgetInfo.width > 0 ? widgetInfo.width : 250} />);
  }
}
