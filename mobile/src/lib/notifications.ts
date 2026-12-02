import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from './api';
import type { ActivityNotice } from '../types';

/**
 * Notifications about shared albums: someone added photos, said something,
 * reacted to your photo, or joined.
 *
 * Two ways in, and a phone uses one:
 * - Pushed, the moment it happens, when this build of the app can get a push
 *   token (it needs Firebase set up for Android; see the README). The server
 *   sends them through Expo.
 * - Otherwise asked for: whenever the app opens, and from the background task
 *   every so often, the app asks the server what is new and shows it itself.
 */

const KEYS = {
  token: 'platen.push.token',
  lastSeen: 'platen.push.lastSeen',
};
/** The Android channel the server's pushes name, so the person can tune them on their own. */
export const CHANNEL = 'shared-albums';

let configured = false;

/** Shows notifications while the app is open too, and sets up the channel. Safe to call often. */
export async function configureNotifications(): Promise<void> {
  if (configured) return;
  configured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Shared albums',
      description: 'When someone adds photos, comments or reacts in an album you share',
      importance: Notifications.AndroidImportance.DEFAULT,
    }).catch(() => {});
  }
}

async function permitted(ask: boolean): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!ask || !current.canAskAgain) return false;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/**
 * After signing in: asks to notify (once), and registers for pushes when this
 * build can. Never throws; without pushes the app falls back to asking.
 */
export async function setUpNotifications(ask = true): Promise<void> {
  try {
    await configureNotifications();
    if (!(await permitted(ask))) return;
    // Starting from now: no flood of everything that happened before.
    if (!(await AsyncStorage.getItem(KEYS.lastSeen))) {
      await AsyncStorage.setItem(KEYS.lastSeen, new Date().toISOString());
    }
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    await api.registerPushToken(token, Platform.OS === 'ios' ? 'ios' : 'android');
    await AsyncStorage.setItem(KEYS.token, token);
  } catch {
    // No push token (no Firebase in this build, or offline): asking it is.
  }
}

/** On signing out: this phone should no longer hear about that account's albums. */
export async function forgetNotifications(): Promise<void> {
  const token = await AsyncStorage.getItem(KEYS.token);
  if (token) await api.unregisterPushToken(token).catch(() => {});
  await AsyncStorage.multiRemove([KEYS.token, KEYS.lastSeen]).catch(() => {});
}

/** What a notice says, as the server's pushes word it. */
export function noticeText(notice: ActivityNotice): string {
  switch (notice.kind) {
    case 'added': {
      const what = `${notice.userName} added ${notice.count === 1 ? 'a photo' : `${notice.count} photos`}`;
      return notice.body ? `${what}: ${notice.body}` : what;
    }
    case 'comment':
      return notice.assetId ? `${notice.userName} on a photo: ${notice.body ?? ''}` : `${notice.userName}: ${notice.body ?? ''}`;
    case 'joined':
      return `${notice.userName} joined`;
  }
}

/**
 * For a phone without pushes: asks what is new in shared albums and shows it.
 * Several things in one album become one notification. Quietly does nothing
 * when the phone has pushes, has not allowed notifications, or is offline.
 */
export async function checkSharedActivity(): Promise<void> {
  try {
    const [token, lastSeen] = await Promise.all([
      AsyncStorage.getItem(KEYS.token),
      AsyncStorage.getItem(KEYS.lastSeen),
    ]);
    if (token || !lastSeen) return;
    if (!(await Notifications.getPermissionsAsync()).granted) return;
    await configureNotifications();

    const notices = await api.sharedActivity(lastSeen);
    if (notices.length === 0) return;

    const byAlbum = new Map<string, ActivityNotice[]>();
    for (const notice of notices) byAlbum.set(notice.albumId, [...(byAlbum.get(notice.albumId) ?? []), notice]);
    for (const [albumId, group] of byAlbum) {
      const latest = group[group.length - 1]!;
      await Notifications.scheduleNotificationAsync({
        content: {
          title: latest.albumName,
          body: group.length === 1 ? noticeText(latest) : `${noticeText(latest)} (and ${group.length - 1} more)`,
          data: { albumId, assetId: latest.assetId ?? undefined, kind: latest.kind },
        },
        trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
      });
    }
    await AsyncStorage.setItem(KEYS.lastSeen, notices[notices.length - 1]!.createdAt);
  } catch {
    // Next time.
  }
}

/** Where a tapped notification leads: the album's activity, or the photo it was about. */
export function notificationTarget(data: unknown): string | null {
  const { albumId, kind } = (data ?? {}) as { albumId?: string; kind?: string };
  if (!albumId) return null;
  return `/album/${albumId}?tab=${kind === 'added' ? 'photos' : 'activity'}`;
}
