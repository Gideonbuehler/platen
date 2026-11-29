import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * What the home-screen widgets show, saved by the app and read by the widgets.
 *
 * Widgets cannot sign in or reach the server themselves, so the app prepares
 * everything — including the photo, already resized and base64-encoded — and
 * the widgets only draw it. Android widgets read this from AsyncStorage in a
 * headless task; iOS gets a copy in the shared App Group (see update.tsx).
 */

export const APP_GROUP = 'group.com.platen.app';
export const PHOTO_WIDGET = 'PlatenPhoto';
export const BACKUP_WIDGET = 'PlatenBackup';
export const MEMORIES_WIDGET = 'PlatenMemories';
export const RECENT_WIDGET = 'PlatenRecent';
export const STATS_WIDGET = 'PlatenStats';

const KEY = 'platen.widget.snapshot';

export interface WidgetPhoto {
  assetId: string;
  title: string;
  subtitle: string;
  /** JPEG, about 720px on the long edge. */
  base64: string;
  width: number;
  height: number;
  /** Which few-hour slot it was picked for; a new slot picks a new photo. */
  slot: number;
}

export interface WidgetBackup {
  enabled: boolean;
  percent: number;
  headline: string;
  pending: number;
  total: number;
  lastRun: string | null;
  /** "Waiting for Wi-Fi." and the like; null when nothing is holding it up. */
  waitingFor: string | null;
}

/** A small image for the collage and recent widgets, about 300px wide. */
export interface WidgetThumb {
  assetId: string;
  base64: string;
  width: number;
  height: number;
}

export interface WidgetCollage {
  title: string;
  photos: WidgetThumb[];
  slot: number;
}

export interface WidgetStats {
  photos: number;
  videos: number;
  usageBytes: number;
  people: number | null;
}

export interface WidgetSnapshot {
  signedIn: boolean;
  photo: WidgetPhoto | null;
  backup: WidgetBackup | null;
  collage: WidgetCollage | null;
  recent: WidgetThumb[];
  stats: WidgetStats | null;
  updatedAt: string;
}

export const EMPTY_SNAPSHOT: WidgetSnapshot = {
  signedIn: false,
  photo: null,
  backup: null,
  collage: null,
  recent: [],
  stats: null,
  updatedAt: new Date(0).toISOString(),
};

export async function readSnapshot(): Promise<WidgetSnapshot> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? { ...EMPTY_SNAPSHOT, ...(JSON.parse(raw) as Partial<WidgetSnapshot>) } : EMPTY_SNAPSHOT;
  } catch {
    return EMPTY_SNAPSHOT;
  }
}

export async function writeSnapshot(snapshot: WidgetSnapshot): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(snapshot));
}
