import { useEffect, useMemo } from 'react';
import * as Notifications from 'expo-notifications';
import { ActivityIndicator, View } from 'react-native';
import { DarkTheme, DefaultTheme, ThemeProvider, type Theme } from '@react-navigation/native';
import { Stack, usePathname, useRouter, useSegments } from 'expo-router';
import * as SystemUI from 'expo-system-ui';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider, useSession } from '../src/lib/session';
import { DialogHost } from '../src/components/DialogHost';
import { onCameraReview, takeCameraReview } from '../src/lib/nativeMedia';
import { routeForOpenedFile } from '../src/lib/openedFile';
import { notificationTarget } from '../src/lib/notifications';
import { takePendingInvite } from '../src/lib/pendingInvite';
// The background task is defined in index.ts: this file does not load when
// the system wakes the app in the background.

/** Notification taps already acted on: the last one is reported again on every start. */
const handledNotifications = new Set<string>();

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
    // An invitation to a shared album shows what it is before signing in.
    const invitation = pathname.startsWith('/invite/');
    if (!user && !onLoginScreen && !openingFile && !invitation) router.replace('/login');
    else if (user && onLoginScreen) {
      // Signed in from an invitation: back to it, to join.
      const invite = takePendingInvite();
      router.replace(invite ? `/invite/${encodeURIComponent(invite)}?auto=1` : '/');
    }
  }, [user, loading, segments, pathname, router]);

  // A notification about a shared album opens it, whether the tap started
  // the app or found it running.
  useEffect(() => {
    if (loading || !user) return;
    const open = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const id = response.notification.request.identifier;
      if (handledNotifications.has(id)) return;
      handledNotifications.add(id);
      const target = notificationTarget(response.notification.request.content.data);
      if (target) router.push(target as never);
    };
    void Notifications.getLastNotificationResponseAsync()
      .then(open)
      .catch(() => {});
    const subscription = Notifications.addNotificationResponseReceivedListener(open);
    return () => subscription.remove();
  }, [loading, user, router]);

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
        {/* Its cover grows out of the tile that was tapped, so the page only fades in around it. */}
        <Stack.Screen
          name="album/[id]"
          options={({ route }) => ({
            headerShown: false,
            animation: (route.params as { grow?: string } | undefined)?.grow ? 'fade' : undefined,
          })}
        />
        <Stack.Screen name="person/[id]" />
        <Stack.Screen name="people-suggestions" options={{ title: 'Same person?' }} />
        <Stack.Screen name="collection/[kind]" />
        <Stack.Screen name="open" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="phone-album/[id]" />
        <Stack.Screen name="edit/[id]" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="trim/[id]" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="places/index" options={{ title: 'Places' }} />
        <Stack.Screen name="places/photos" />
        <Stack.Screen name="secure" options={{ title: 'Secure folder' }} />
        <Stack.Screen name="copies" options={{ title: 'Copies' }} />
        {/* See-through like the viewer: the story draws its own dark backdrop,
            which fades as it is swiped down, and what shows through it should
            be the screen it was opened from, not a flat page colour. */}
        <Stack.Screen
          name="memory"
          options={{
            headerShown: false,
            animation: 'fade',
            presentation: 'transparentModal',
            contentStyle: { backgroundColor: 'transparent' },
          }}
        />
        <Stack.Screen name="group/[id]" />
        <Stack.Screen name="group-edit" />
        <Stack.Screen name="invite/[token]" options={{ title: 'Invitation' }} />
        <Stack.Screen name="album-add/[id]" options={{ title: 'Add photos' }} />
        <Stack.Screen
          name="photo/[id]"
          // No animation of its own: the photo grows into place over the grid,
          // and the viewer fades itself in when opened otherwise.
          // A see-through modal, so the grid stays drawn behind it: the photo
          // grows out of its tile and shrinks back into it on this screen
          // (FlyingPhoto), and swiping it down reveals the grid as the
          // backdrop fades.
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
          {/* The app's dialogs and toasts, above every screen. */}
          <DialogHost />
        </SessionProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
