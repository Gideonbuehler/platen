/**
 * App entry.
 *
 * Expo Router's own entry, plus the Android home-screen widgets' task handler,
 * which has to be registered before the app renders because Android may start
 * the JS runtime just to draw a widget, with no UI at all.
 */
import 'expo-router/entry';
import { Platform } from 'react-native';
import { registerWidgetConfigurationScreen, registerWidgetTaskHandler } from 'react-native-android-widget';
import { widgetTaskHandler } from './src/widgets/android/taskHandler';
import { WidgetConfigurationScreen } from './src/widgets/android/WidgetConfiguration';

if (Platform.OS === 'android') {
  registerWidgetTaskHandler(widgetTaskHandler);
  // Choosing what a photo widget shows: a person, a group, or on this day.
  registerWidgetConfigurationScreen(WidgetConfigurationScreen);
}
