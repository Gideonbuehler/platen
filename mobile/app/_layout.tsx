import { useEffect, useMemo } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { DarkTheme, DefaultTheme, ThemeProvider, type Theme } from '@react-navigation/native';
import { Stack, usePathname, useRouter, useSegments } from 'expo-router';
import * as SystemUI from 'expo-system-ui';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider, useSession } from '../src/lib/session';
import { DialogHost } from '../src/components/DialogHost';
import { ZoomOverlay } from '../src/components/ZoomOverlay';
import { onCameraReview, takeCameraReview } from '../src/lib/nativeMedia';
import { routeForOpenedFile } from '../src/lib/openedFile';
import '../src/lib/backgroundTask'; // registers the TaskManager task definition

/**
 * Auth gate.
 *
 * The task definition must be imported at module scope (above) rather than
 * inside a component: iOS wakes the app straight into the background task, and
 * TaskManager throws if the task is not already defined when that happens.
 */
function RootNavigator() {
  const { user, loading, palette, isDark } = useSession();
  const segments = useSegments();
  const pathname = usePathname();
  const router = useRouter();

  // Nothing in the app may be white unless the theme says so. The window
  // behind every screen shows through whenever a screen is not drawn yet, as
  // when the photo viewer fades away; left alone it is Android's default
  // white, which is the white screen people saw on the way back.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(palette.surfaceBase);
  }, [palette.surfaceBase]);

  // The navigators paint with this theme's background between screens.
  const navigationTheme = useMemo<Theme>(() => {
    const base = isDark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: palette.accent,
        background: palette.surfaceBase,
        card: palette.surfaceBase,
        text: palette.textPrimary,
        border: palette.borderSubtle,
      },
    };
  }, [isDark, palette]);

  useEffect(() => {
    if (loading) return;

    // `segments[0]` is 'login' on the sign-in screen and '(tabs)' inside the
    // app, so a group never confuses the gate.
    const onLoginScreen = segments[0] === 'login';
    // A file opened from another app, or a photo the camera opened, shows
    // without signing in: it is on the phone, not the server.
    const openingFile =
      (segments[0] as string | undefined) === 'open' ||
      pathname.startsWith('/photo/local-') ||
      pathname.startsWith('/edit/local-') ||
      pathname.startsWith('/trim/local-');
    if (!user && !onLoginScreen && !openingFile) router.replace('/login');
    else if (user && onLoginScreen) router.replace('/');
  }, [user, loading, segments, pathname, router]);

  // The camera's thumbnail: open that photo in the viewer, whether the tap
  // started the app or found it already running.
  useEffect(() => {
    if (loading) return;
    const launched = takeCameraReview();
    if (launched) router.push(routeForOpenedFile(launched) as never);
    return onCameraReview((uri) => router.push(routeForOpenedFile(uri) as never));
  }, [loading, router]);

  if (loading) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: palette.surfaceBase,
        }}
      >
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  return (
    <ThemeProvider value={navigationTheme}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: palette.surfaceBase },
          headerTintColor: palette.textPrimary,
          headerTitleStyle: { fontWeight: '600' },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: palette.surfaceBase },
        }}
      >
        {/* The tab group brings its own headers. */}
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="backup" options={{ title: 'Backup' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="server-settings" options={{ title: 'Server settings' }} />
        <Stack.Screen name="album/[id]" />
        <Stack.Screen name="person/[id]" />
        <Stack.Screen name="people-suggestions" options={{ title: 'Same person?' }} />
        <Stack.Screen name="collection/[kind]" />
        <Stack.Screen name="open" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="phone-album/[id]" />
        <Stack.Screen name="edit/[id]" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="trim/[id]" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="places/index" options={{ title: 'Places' }} />
        <Stack.Screen name="places/photos" />
        <Stack.Screen name="duplicates" options={{ title: 'Lookalikes' }} />
        <Stack.Screen name="memory" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="group/[id]" />
        <Stack.Screen name="group-edit" />
        <Stack.Screen
          name="photo/[id]"
          // No animation of its own: the photo grows into place over the grid
          // (ZoomOverlay), and the viewer fades itself in when opened otherwise.
          // A see-through modal, so the grid stays drawn behind it: swiping a
          // photo down reveals the grid as the backdrop fades, and the photo
          // closing can be measured into a tile that is really on screen.
          options={{
            title: '',
            headerTransparent: true,
            animation: 'none',
            presentation: 'transparentModal',
            contentStyle: { backgroundColor: 'transparent' },
          }}
        />
      </Stack>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  // Gestures (the grid's pinch-to-resize) need this at the root.
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <SessionProvider>
          <RootNavigator />
          {/* The photo moving between a grid and the viewer. */}
          <ZoomOverlay />
          {/* The app's dialogs and toasts, above every screen. */}
          <DialogHost />
        </SessionProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
