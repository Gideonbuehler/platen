import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import { BACKUP_WIDGET, PHOTO_WIDGET, readSnapshot } from '../snapshot';
import { BackupWidget } from './BackupWidget';
import { PhotoWidget } from './PhotoWidget';

/**
 * Android calls this, in a headless JS task, when a widget is added, resized
 * or due for its periodic update. It only redraws what the app last saved:
 * fetching from the server here would need the app's session, and a widget
 * that silently fails to sign in is worse than one that is a little stale.
 * Taps are handled by the widgets' own OPEN_URI actions.
 */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps): Promise<void> {
  const { widgetAction, widgetInfo, renderWidget } = props;
  if (widgetAction === 'WIDGET_DELETED' || widgetAction === 'WIDGET_CLICK') return;

  const snapshot = await readSnapshot();
  if (widgetInfo.widgetName === PHOTO_WIDGET) {
    renderWidget(<PhotoWidget snapshot={snapshot} width={widgetInfo.width} height={widgetInfo.height} />);
  } else if (widgetInfo.widgetName === BACKUP_WIDGET) {
    renderWidget(<BackupWidget snapshot={snapshot} width={widgetInfo.width} />);
  }
}
