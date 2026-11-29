import { ExtensionStorage } from '@bacons/apple-targets';
import * as FileSystem from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';
import { requestWidgetUpdate } from 'react-native-android-widget';
import { api, getAccessToken, previewUrl } from '../lib/api';
import { getBlockedReason, getSettings, getStats } from '../lib/backup';
import type { Asset } from '../types';
import { BackupWidget } from './android/BackupWidget';
import { PhotoWidget } from './android/PhotoWidget';
import { backupSummary, choosePhoto, type PhotoCandidate } from './pick';
import {
  APP_GROUP,
  BACKUP_WIDGET,
  EMPTY_SNAPSHOT,
  PHOTO_WIDGET,
  readSnapshot,
  writeSnapshot,
  type WidgetBackup,
  type WidgetPhoto,
  type WidgetSnapshot,
} from './snapshot';

/**
 * Refreshes what the home-screen widgets show.
 *
 * Called when the app opens, after every backup run (foreground and
 * background) and on sign-in and sign-out. Backup progress is recomputed each
 * time; the photo changes at most once per slot so the widget is not a slot
 * machine, and a failed fetch keeps the previous photo rather than blanking it.
 * Never throws: a widget is never worth breaking a backup over.
 */

const PHOTO_SLOT_MS = 4 * 60 * 60 * 1000;
const PHOTO_EDGE = 720;

let inFlight: Promise<void> | null = null;

export function refreshWidgets(options: { newPhoto?: boolean } = {}): Promise<void> {
  if (!inFlight) {
    inFlight = run(options)
      // Never thrown to the caller, but logged: a widget that silently stays
      // blank is the hardest kind of bug to chase on a phone.
      .catch((err: unknown) => console.warn('Platen widgets: refresh failed', err))
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}

/** After sign-out: nothing of the library should stay on the home screen. */
export async function clearWidgets(): Promise<void> {
  await writeSnapshot(EMPTY_SNAPSHOT).catch(() => {});
  await publish(EMPTY_SNAPSHOT).catch(() => {});
}

async function run({ newPhoto }: { newPhoto?: boolean }): Promise<void> {
  const previous = await readSnapshot();
  const signedIn = (await getAccessToken().catch(() => null)) !== null;

  if (!signedIn) {
    await writeSnapshot(EMPTY_SNAPSHOT);
    await publish(EMPTY_SNAPSHOT);
    return;
  }

  const [backup, photo] = await Promise.all([
    readBackup().catch(() => previous.backup),
    readPhoto(previous.photo, newPhoto === true).catch(() => previous.photo),
  ]);

  const snapshot: WidgetSnapshot = { signedIn, backup, photo, updatedAt: new Date().toISOString() };
  await writeSnapshot(snapshot);
  await publish(snapshot);
}

async function readBackup(): Promise<WidgetBackup> {
  const settings = await getSettings();
  const stats = await getStats();
  const waitingFor = settings.enabled ? await getBlockedReason(settings).catch(() => null) : null;
  return {
    enabled: settings.enabled,
    ...backupSummary(stats),
    pending: stats.pending,
    total: stats.total,
    lastRun: stats.lastRun,
    waitingFor,
  };
}

const toCandidate = (asset: Asset): PhotoCandidate => ({
  id: asset.id,
  type: asset.type,
  takenAt: asset.takenAt,
  takenAtOffset: asset.takenAtOffset,
});

async function readPhoto(previous: WidgetPhoto | null, force: boolean): Promise<WidgetPhoto | null> {
  const slot = Math.floor(Date.now() / PHOTO_SLOT_MS) + (force ? Math.floor(Math.random() * 1000) : 0);
  if (!force && previous && previous.slot === slot) return previous;

  const [memories, favorites, recent] = await Promise.all([
    api.memories().catch(() => []),
    api.favorites().then((page) => page.items).catch(() => []),
    api.timeline(undefined, 60).then((page) => page.items).catch(() => []),
  ]);

  const choice = choosePhoto(
    {
      memories: memories.map((memory) => ({ yearsAgo: memory.yearsAgo, assets: memory.assets.map(toCandidate) })),
      favorites: favorites.map(toCandidate),
      recent: recent.map(toCandidate),
    },
    slot,
  );
  if (!choice) return null;
  if (previous && previous.assetId === choice.assetId) return { ...previous, ...choice, slot };

  // The 1600px preview, shrunk on the phone: small enough to keep in storage
  // and hand to the widget, big enough to stay sharp on a large widget.
  const target = `${FileSystem.cacheDirectory}widget-photo-source`;
  const download = await FileSystem.downloadAsync(await previewUrl(choice.assetId), target);
  if (download.status !== 200) throw new Error(`Preview download failed (${download.status})`);

  try {
    const probe = await manipulateAsync(download.uri, []);
    const resize =
      probe.width >= probe.height
        ? { width: Math.min(PHOTO_EDGE, probe.width) }
        : { height: Math.min(PHOTO_EDGE, probe.height) };
    const image = await manipulateAsync(download.uri, [{ resize }], {
      compress: 0.78,
      format: SaveFormat.JPEG,
      base64: true,
    });
    if (!image.base64) throw new Error('Could not encode the widget photo');

    return {
      ...choice,
      base64: image.base64,
      width: image.width,
      height: image.height,
      slot,
    };
  } finally {
    await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
  }
}

/** Hands the snapshot to whichever widget system this platform has. */
async function publish(snapshot: WidgetSnapshot): Promise<void> {
  if (Platform.OS === 'android') {
    await Promise.all([
      requestWidgetUpdate({
        widgetName: PHOTO_WIDGET,
        renderWidget: (info) => (
          <PhotoWidget snapshot={snapshot} width={info.width || 160} height={info.height || 160} />
        ),
      }),
      requestWidgetUpdate({
        widgetName: BACKUP_WIDGET,
        renderWidget: (info) => <BackupWidget snapshot={snapshot} width={info.width || 250} />,
      }),
    ]);
    return;
  }

  if (Platform.OS === 'ios') {
    // Flat keys in the App Group's UserDefaults, read by targets/widget.
    const storage = new ExtensionStorage(APP_GROUP);
    const { photo, backup } = snapshot;
    storage.set('signedIn', snapshot.signedIn ? 1 : 0);
    storage.set('photoBase64', photo?.base64 ?? '');
    storage.set('photoAssetId', photo?.assetId ?? '');
    storage.set('photoTitle', photo?.title ?? '');
    storage.set('photoSubtitle', photo?.subtitle ?? '');
    storage.set('backupKnown', backup ? 1 : 0);
    storage.set('backupEnabled', backup?.enabled ? 1 : 0);
    storage.set('backupPercent', backup?.percent ?? 0);
    storage.set('backupHeadline', backup?.headline ?? '');
    storage.set('backupPending', backup?.pending ?? 0);
    storage.set('backupLastRun', backup?.lastRun ?? '');
    storage.set('backupWaitingFor', backup?.waitingFor ?? '');
    ExtensionStorage.reloadWidget();
  }
}
