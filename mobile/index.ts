/**
 * App entry.
 *
 * Expo Router's own entry, plus the Android home-screen widgets' task handler,
 * which has to be registered before the app renders because Android may start
 * the JS runtime just to draw a widget, with no UI at all.
 */
import 'expo-router/entry';
import { Platform } from 'react-native';
import { registerWidgetTaskHandler } from 'react-native-android-widget';
import { widgetTaskHandler } from './src/widgets/android/taskHandler';

if (Platform.OS === 'android') {
  registerWidgetTaskHandler(widgetTaskHandler);
}
