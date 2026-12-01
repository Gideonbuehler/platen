import { ExtensionStorage } from '@bacons/apple-targets';
import * as FileSystem from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';
import { getWidgetInfo, requestWidgetUpdate, requestWidgetUpdateById } from 'react-native-android-widget';
import { api, getAccessToken, previewUrl, thumbnailUrl } from '../lib/api';
import { getBlockedReason, getSettings, getStats } from '../lib/backup';
import { showPhotoFlipper } from '../lib/nativeMedia';
import type { Asset } from '../types';
import { BackupWidget } from './android/BackupWidget';
import { PhotoWidget } from './android/PhotoWidget';
import {
  backupSummary,
  captureDateLabel,
  chooseCollage,
  choosePhoto,
  chooseRecent,
  chooseRotation,
  type PhotoCandidate,
} from './pick';
import { optionsFor, ROTATION_SIZE, rotationSlotMs } from './options';
import {
  flipperFor,
  photoForWidget,
  readRotation,
  readRotations,
  readWidgetOptions,
  readWidgetSources,
  slowestIntervals,
  writeRotation,
  type Rotation,
  type WidgetSource,
} from './sources';
import {
  APP_GROUP,
  BACKUP_WIDGET,
  EMPTY_SNAPSHOT,
  PHOTO_WIDGET,
  MEMORIES_WIDGET,
  readSnapshot,
  RECENT_WIDGET,
  STATS_WIDGET,
  writeSnapshot,
  type WidgetBackup,
  type WidgetCollage,
  type WidgetPhoto,
  type WidgetSnapshot,
  type WidgetStats,
  type WidgetThumb,
} from './snapshot';
import { MemoriesWidget } from './android/MemoriesWidget';
import { RecentWidget } from './android/RecentWidget';
import { StatsWidget } from './android/StatsWidget';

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
/** A little smaller for rotations, which keep several photos each. */
const ROTATION_EDGE = 600;
const THUMB_EDGE = 300;

interface Sources {
  memories: { yearsAgo: number; assets: PhotoCandidate[] }[];
  favorites: PhotoCandidate[];
  recent: PhotoCandidate[];
}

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

  // The photo lists are fetched once per refresh and shared by the photo,
  // collage and recent widgets.
  let sources: Promise<Sources> | null = null;
  const loadSources = () => (sources ??= fetchSources());

  // Thumbnails already on hand, by photo, so a refresh downloads only what is new.
  const known = new Map<string, WidgetThumb>();
  for (const item of [...(previous.collage?.photos ?? []), ...previous.recent]) known.set(item.assetId, item);

  const force = newPhoto === true;
  const [backup, photo, collage, recent, stats] = await Promise.all([
    readBackup().catch(() => previous.backup),
    readPhoto(previous.photo, force, loadSources).catch(() => previous.photo),
    readCollage(previous.collage, force, loadSources, known).catch(() => previous.collage),
    readRecent(loadSources, known).catch(() => previous.recent),
    readStats().catch(() => previous.stats),
  ]);

  const snapshot: WidgetSnapshot = {
    signedIn,
    backup,
    photo,
    collage,
    recent,
    stats,
    updatedAt: new Date().toISOString(),
  };
  await writeSnapshot(snapshot);
  // The widgets showing one person or group, each with its own rotation.
  await refreshRotations(force).catch((err: unknown) => console.warn('Platen widgets: rotations failed', err));
  await publish(snapshot);
}

/**
 * Every rotation a widget is set to, refreshed once per slot (or now, when
 * forced). A slot lasts long enough for each photo to get its turn at the
 * slowest interval chosen for that person or group.
 */
async function refreshRotations(force: boolean): Promise<void> {
  const chosen = slowestIntervals(await readWidgetSources(), await readWidgetOptions());
  await Promise.all(
    [...chosen].map(async ([key, { source, everyMs, size }]) => {
      const previous = await readRotation(key);
      const slotMs = rotationSlotMs(everyMs);
      const slot = rotationSlot(slotMs, force);
      const current =
        previous &&
        previous.slot === slot &&
        previous.slotMs === slotMs &&
        (previous.size ?? ROTATION_SIZE) === size &&
        previous.photos.length > 0;
      if (!force && current) return;
      try {
        await writeRotation(key, { ...(await buildRotation(source, slot, previous, size)), slotMs, size });
      } catch (err) {
        // The last rotation keeps showing until the next try.
        console.warn(`Platen widgets: could not refresh ${key}`, err);
      }
    }),
  );
}

/** Photos of one person or group, encoded for the widget; ones already on hand are reused. */
export async function buildRotation(
  source: Exclude<WidgetSource, { kind: 'memories' }>,
  slot: number,
  previous: Rotation | null,
  size = ROTATION_SIZE,
): Promise<Rotation> {
  const page = source.kind === 'person' ? await api.personAssets(source.id) : await api.groupAssets(source.id);
  const picks = chooseRotation(page.items.map(toCandidate), slot, size);
  const known = new Map((previous?.photos ?? []).map((photo) => [photo.assetId, photo]));
  const photos: WidgetPhoto[] = [];
  for (const pick of picks) {
    const subtitle = captureDateLabel(pick.takenAt, pick.takenAtOffset);
    const have = known.get(pick.id);
    if (have) {
      photos.push({ ...have, title: source.name, subtitle, slot });
      continue;
    }
    try {
      photos.push({ assetId: pick.id, title: source.name, subtitle, slot, ...(await encodePhoto(pick.id, ROTATION_EDGE)) });
    } catch {
      // One photo that will not download is left out of the rotation.
    }
  }
  return { photos, slot };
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
  people: asset.groupPeople,
});

async function fetchSources(): Promise<Sources> {
  const [memories, favorites, recent] = await Promise.all([
    api.memories().catch(() => []),
    api.favorites().then((page) => page.items).catch(() => []),
    api.timeline(undefined, 60).then((page) => page.items).catch(() => []),
  ]);
  return {
    memories: memories.map((memory) => ({ yearsAgo: memory.yearsAgo, assets: memory.assets.map(toCandidate) })),
    favorites: favorites.map(toCandidate),
    recent: recent.map(toCandidate),
  };
}

/** The few-hour slot now, which a widget's photo or rotation is picked for. */
export const currentSlot = () => Math.floor(Date.now() / PHOTO_SLOT_MS);

const slotNow = (force: boolean) =>
  Math.floor(Date.now() / PHOTO_SLOT_MS) + (force ? Math.floor(Math.random() * 1000) : 0);

/** The slot a rotation of this slot length is picked for now; forced, a fresh pick. */
export const rotationSlot = (slotMs: number, force = false) =>
  Math.floor(Date.now() / slotMs) + (force ? Math.floor(Math.random() * 1000) : 0);

async function readPhoto(
  previous: WidgetPhoto | null,
  force: boolean,
  loadSources: () => Promise<Sources>,
): Promise<WidgetPhoto | null> {
  const slot = slotNow(force);
  if (!force && previous && previous.slot === slot) return previous;

  const choice = choosePhoto(await loadSources(), slot);
  if (!choice) return null;
  if (previous && previous.assetId === choice.assetId) return { ...previous, ...choice, slot };

  return { ...choice, ...(await encodePhoto(choice.assetId, PHOTO_EDGE)), slot };
}

/**
 * The 1600px preview, shrunk on the phone: small enough to keep in storage
 * and hand to the widget, big enough to stay sharp on a large widget.
 */
async function encodePhoto(assetId: string, edge: number): Promise<{ base64: string; width: number; height: number }> {
  const target = `${FileSystem.cacheDirectory}widget-photo-${assetId}`;
  const download = await FileSystem.downloadAsync(await previewUrl(assetId), target);
  if (download.status !== 200) throw new Error(`Preview download failed (${download.status})`);

  try {
    const probe = await manipulateAsync(download.uri, []);
    const resize =
      probe.width >= probe.height ? { width: Math.min(edge, probe.width) } : { height: Math.min(edge, probe.height) };
    const image = await manipulateAsync(download.uri, [{ resize }], {
      compress: 0.78,
      format: SaveFormat.JPEG,
      base64: true,
    });
    if (!image.base64) throw new Error('Could not encode the widget photo');
    return { base64: image.base64, width: image.width, height: image.height };
  } finally {
    await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
  }
}

/** A thumbnail, shrunk and encoded for a widget; reused if already on hand. */
async function thumb(assetId: string, known: Map<string, WidgetThumb>): Promise<WidgetThumb> {
  const have = known.get(assetId);
  if (have) return have;

  const target = `${FileSystem.cacheDirectory}widget-thumb-${assetId}`;
  const download = await FileSystem.downloadAsync(await thumbnailUrl(assetId), target);
  if (download.status !== 200) throw new Error(`Thumbnail download failed (${download.status})`);
  try {
    const image = await manipulateAsync(download.uri, [{ resize: { width: THUMB_EDGE } }], {
      compress: 0.75,
      format: SaveFormat.JPEG,
      base64: true,
    });
    if (!image.base64) throw new Error('Could not encode a widget thumbnail');
    const made = { assetId, base64: image.base64, width: image.width, height: image.height };
    known.set(assetId, made);
    return made;
  } finally {
    await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
  }
}

/** Thumbnails for several photos; one that fails is left out rather than failing the rest. */
async function thumbs(ids: string[], known: Map<string, WidgetThumb>): Promise<WidgetThumb[]> {
  const results = await Promise.allSettled(ids.map((id) => thumb(id, known)));
  return results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
}

async function readCollage(
  previous: WidgetCollage | null,
  force: boolean,
  loadSources: () => Promise<Sources>,
  known: Map<string, WidgetThumb>,
): Promise<WidgetCollage | null> {
  const slot = slotNow(force);
  if (!force && previous && previous.slot === slot) return previous;
  const choice = chooseCollage(await loadSources(), slot);
  if (!choice) return null;
  return { title: choice.title, photos: await thumbs(choice.assetIds, known), slot };
}

async function readRecent(
  loadSources: () => Promise<Sources>,
  known: Map<string, WidgetThumb>,
): Promise<WidgetThumb[]> {
  return thumbs(chooseRecent((await loadSources()).recent), known);
}

async function readStats(): Promise<WidgetStats> {
  const [library, people] = await Promise.all([
    api.libraryStats(),
    api.people().then((list) => list.length).catch(() => null),
  ]);
  return { photos: library.photos, videos: library.videos, usageBytes: library.usageBytes, people };
}

/** Hands the snapshot to whichever widget system this platform has. */
async function publish(snapshot: WidgetSnapshot): Promise<void> {
  if (Platform.OS === 'android') {
    const sources = await readWidgetSources();
    const options = await readWidgetOptions();
    const rotations = await readRotations(sources);
    const now = Date.now();
    // Photo widgets one at a time: each is either a flipper the home screen
    // runs itself (a fast interval) or drawn the ordinary way.
    const photoWidgets = await getWidgetInfo(PHOTO_WIDGET).catch(() => []);
    await Promise.all([
      ...photoWidgets.map(async (info) => {
        const flipper = flipperFor(info.widgetId, sources, options, rotations);
        if (flipper) {
          await showPhotoFlipper(
            info.widgetId,
            flipper.photos,
            flipper.everyMs,
            flipper.showCaption,
            info.width || 160,
            info.height || 160,
          );
          return;
        }
        await requestWidgetUpdateById({
          widgetName: PHOTO_WIDGET,
          widgetId: info.widgetId,
          renderWidget: () => (
            <PhotoWidget
              snapshot={snapshot}
              photo={photoForWidget(info.widgetId, snapshot, sources, rotations, now, options)}
              showCaption={optionsFor(info.widgetId, options).showCaption}
              width={info.width || 160}
              height={info.height || 160}
            />
          ),
        });
      }),
      requestWidgetUpdate({
        widgetName: MEMORIES_WIDGET,
        renderWidget: (info) => (
          <MemoriesWidget snapshot={snapshot} width={info.width || 250} height={info.height || 160} />
        ),
      }),
      requestWidgetUpdate({
        widgetName: RECENT_WIDGET,
        renderWidget: (info) => (
          <RecentWidget snapshot={snapshot} width={info.width || 250} height={info.height || 90} />
        ),
      }),
      requestWidgetUpdate({
        widgetName: STATS_WIDGET,
        renderWidget: (info) => <StatsWidget snapshot={snapshot} width={info.width || 160} />,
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
