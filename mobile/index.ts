/**
 * App entry.
 *
 * Expo Router's own entry, plus what has to be registered before the app
 * renders, because Android (and iOS) may start the JS runtime with no UI at
 * all: the background backup task, and the Android home-screen widgets' task
 * handler. Nothing under app/ loads in that case, so neither can live there.
 */
import 'expo-router/entry';
// Defines the background task (TaskManager.defineTask). It must be defined on
// every start, including a background-only one, or expo-task-manager drops
// the task the first time it fires.
import './src/lib/backgroundTask';
import { Platform } from 'react-native';
import { registerWidgetConfigurationScreen, registerWidgetTaskHandler } from 'react-native-android-widget';
import { widgetTaskHandler } from './src/widgets/android/taskHandler';
import { WidgetConfigurationScreen } from './src/widgets/android/WidgetConfiguration';

if (Platform.OS === 'android') {
  registerWidgetTaskHandler(widgetTaskHandler);
  // Choosing what a photo widget shows: a person, a group, or on this day.
  registerWidgetConfigurationScreen(WidgetConfigurationScreen);
}
