import AsyncStorage from '@react-native-async-storage/async-storage';
import * as MediaLibrary from 'expo-media-library';
import { api, getServerUrl, isSignedIn } from './api';
import { getDeviceId, getGalleryLinks } from './backup';
import {
  applyMirrorResults,
  emptyMirrorState,
  isCameraRoll,
  pendingPhoneIds,
  planMirrorSync,
  type MirrorPlan,
  type MirrorState,
  type PhoneAlbum,
} from './albumMirrorPlan';
import { phoneFolderName } from './sharedSavePlan';
import type { Album } from '../types';

/**
 * The phone's own albums, mirrored as Platen albums, so any of them can be
 * shared without making it again by hand. The rules are in albumMirrorPlan.ts
 * and on the server (routes/albumMirrors.ts); this reads the phone, sends
 * each album that changed, and remembers what it sent.
 *
 * A mirrored album holds the Platen copies of its phone photos, so it fills in
 * as backup sends them; the album screen can back the rest up there and then.
 * It is private until shared, like any album.
 */

const KEYS = {
  /** Off by choice only: on unless turned off. */
  enabled: 'platen.mirror.enabled',
  state: 'platen.mirror.state',
  /**
   * Folders shared by hand with the "Share as a Platen album" this replaced:
   * folder id → { albumId, name }. Each becomes a mirror of the same album
   * on the next sync, and leaves this list.
   */
  legacyFolders: 'platen.folderAlbums',
} as const;
/** session.tsx keeps the signed-in user here. */
const USER_KEY = 'platen.session.user';

/** Whether the phone's albums are mirrored. On unless turned off. */
export async function isMirroringOn(): Promise<boolean> {
  return (await AsyncStorage.getItem(KEYS.enabled)) !== 'false';
}

export async function setMirroring(on: boolean): Promise<void> {
  await AsyncStorage.setItem(KEYS.enabled, String(on));
}

async function readScope(): Promise<{ scope: string; userId: string } | null> {
  const [server, rawUser] = await Promise.all([getServerUrl(), AsyncStorage.getItem(USER_KEY)]);
  if (!server || !rawUser) return null;
  try {
    const user = JSON.parse(rawUser) as { id?: string };
    return user.id ? { scope: `${server}|${user.id}`, userId: user.id } : null;
  } catch {
    return null;
  }
}

async function readState(scope: string): Promise<MirrorState> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.state);
    const state = raw ? (JSON.parse(raw) as MirrorState) : null;
    // Another server or account: what was sent there means nothing here.
    return state && state.scope === scope && state.mirrors ? state : emptyMirrorState(scope);
  } catch {
    return emptyMirrorState(scope);
  }
}

async function writeState(state: MirrorState): Promise<void> {
  try {
    await AsyncStorage.setItem(KEYS.state, JSON.stringify(state));
  } catch {
    // Storage full: the next sync sends everything again, which is harmless.
  }
}

async function readLegacyFolders(): Promise<Record<string, { albumId: string }>> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.legacyFolders);
    return raw ? (JSON.parse(raw) as Record<string, { albumId: string }>) : {};
  } catch {
    return {};
  }
}

async function dropLegacyFolders(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const legacy = await readLegacyFolders();
  for (const id of ids) delete legacy[id];
  await AsyncStorage.setItem(KEYS.legacyFolders, JSON.stringify(legacy)).catch(() => {});
}

/**
 * Every album on the phone, with what is in it. The camera roll's photos are
 * read only when it is mirrored (`listAnyway`): it is the whole library.
 */
async function readPhoneAlbums(listAnyway: ReadonlySet<string>): Promise<PhoneAlbum[]> {
  // iOS: the person's own albums, not "Recents", "Favourites" and the other
  // smart albums. Android: the folders (Camera, Screenshots, WhatsApp…).
  const albums = await MediaLibrary.getAlbumsAsync();
  const result: PhoneAlbum[] = [];
  for (const album of albums) {
    const phoneIds: string[] = [];
    if (album.assetCount > 0 && (!isCameraRoll(album.title) || listAnyway.has(album.id))) {
      let after: string | undefined;
      let hasNextPage = true;
      while (hasNextPage) {
        const page = await MediaLibrary.getAssetsAsync({
          album,
          first: 1000,
          after,
          mediaType: [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video],
        });
        for (const asset of page.assets) phoneIds.push(asset.id);
        after = page.endCursor;
        hasNextPage = page.hasNextPage;
      }
    }
    result.push({ id: album.id, title: album.title, phoneIds });
  }
  return result;
}

let running: Promise<number> | null = null;

/**
 * Brings the Platen albums in step with the phone's. Resolves with how many
 * albums it changed. One at a time: a second call while one runs gets the same.
 *
 * `minIntervalMs`: skip if the last sync was more recent than this (app opens
 * and the background task call it often; reading every album is real work).
 */
export function syncPhoneAlbums(options: { minIntervalMs?: number } = {}): Promise<number> {
  running ??= sync(options).finally(() => {
    running = null;
  });
  return running;
}

async function sync({ minIntervalMs }: { minIntervalMs?: number }): Promise<number> {
  if (!(await isMirroringOn()) || !(await isSignedIn())) return 0;
  // With access to only some photos, phone albums look emptier than they
  // are, and syncing would take photos out of the Platen albums.
  const permission = await MediaLibrary.getPermissionsAsync();
  if (!permission.granted || permission.accessPrivileges === 'limited') return 0;

  const who = await readScope();
  if (!who) return 0;
  let state = await readState(who.scope);
  if (minIntervalMs && state.lastSync && Date.now() - Date.parse(state.lastSync) < minIntervalMs) return 0;

  const [deviceId, { links }, albums, legacy] = await Promise.all([
    getDeviceId(),
    getGalleryLinks(),
    api.albums(),
    readLegacyFolders(),
  ]);
  const serverMirrors = albums
    .filter((album) => album.ownerId === who.userId && album.mirror?.deviceId === deviceId)
    .map((album) => ({ albumId: album.id, sourceId: album.mirror!.sourceId }));

  // Folders shared by hand before: mirrored from now on, into the same album
  // (still there, and still the person's), whatever the rules would say.
  const adopt: Record<string, string> = {};
  const owned = new Set(albums.filter((album) => album.ownerId === who.userId).map((album) => album.id));
  const goneLegacy: string[] = [];
  for (const [folderId, link] of Object.entries(legacy)) {
    if (!owned.has(link.albumId) || state.stopped.includes(folderId)) goneLegacy.push(folderId);
    else adopt[folderId] = link.albumId;
  }
  await dropLegacyFolders(goneLegacy);
  if (Object.keys(adopt).length > 0) {
    state = { ...state, included: [...new Set([...(state.included ?? []), ...Object.keys(adopt)])] };
  }

  const phoneAlbums = await readPhoneAlbums(
    new Set([...(state.included ?? []), ...serverMirrors.map((mirror) => mirror.sourceId)]),
  );
  const onPhone = new Set(phoneAlbums.map((album) => album.id));
  // A folder deleted from the phone since: its album stays, as an ordinary one.
  await dropLegacyFolders(Object.keys(adopt).filter((id) => !onPhone.has(id) && phoneAlbums.length > 0));

  const plan = planMirrorSync({
    phoneAlbums,
    links,
    serverMirrors,
    state,
    // The phone albums Platen makes for photos saved from other people's albums.
    excludedTitles: albums.filter((album) => album.ownerId !== who.userId).map((album) => phoneFolderName(album.name)),
  });

  let changed = 0;
  const removed: string[] = [];
  const made: Record<string, string | null> = {};
  const save = async (done: MirrorPlan) => {
    state = applyMirrorResults(state, done, { made, removed }, new Date().toISOString());
    await writeState(state);
  };

  for (const sourceId of plan.removals) {
    try {
      await api.unmirrorAlbum(deviceId, sourceId);
      removed.push(sourceId);
      changed++;
    } catch {
      // Next time.
    }
  }

  for (const [index, upsert] of plan.upserts.entries()) {
    try {
      const result = await api.mirrorAlbum({
        deviceId,
        sourceId: upsert.sourceId,
        name: upsert.name,
        assetIds: upsert.assetIds,
        ...(upsert.previousSourceId ? { previousSourceId: upsert.previousSourceId } : {}),
        ...(adopt[upsert.sourceId] ? { albumId: adopt[upsert.sourceId] } : {}),
        allowEmpty: upsert.allowEmpty || adopt[upsert.sourceId] !== undefined,
      });
      made[upsert.sourceId] = result.album?.id ?? null;
      if (adopt[upsert.sourceId] && result.album) await dropLegacyFolders([upsert.sourceId]);
      if (result.created || result.adopted || result.added > 0 || result.removed > 0) changed++;
    } catch {
      // Next time: left out of `made`, so it is sent again.
    }
    // Every few albums, so a background run cut short keeps what it did.
    if (index % 5 === 4) await save(plan);
  }

  await save(plan);
  if (changed > 0) console.log(`[platen albums] ${changed} phone album(s) brought in step`);
  return changed;
}

/** Stops mirroring one phone album. Its Platen album stays, as an ordinary album. */
export async function stopMirroring(sourceId: string): Promise<void> {
  const who = await readScope();
  if (!who) return;
  await api.unmirrorAlbum(await getDeviceId(), sourceId, true);
  const state = await readState(who.scope);
  delete state.mirrors[sourceId];
  if (!state.stopped.includes(sourceId)) state.stopped.push(sourceId);
  await writeState(state);
}

/**
 * Mirrors one phone album, now: the camera roll (left out unless asked for),
 * or one that was stopped. Resolves with its Platen album, if one was made.
 */
export async function mirrorFolder(sourceId: string): Promise<string | null> {
  const who = await readScope();
  if (!who) return null;
  const state = await readState(who.scope);
  await writeState({
    ...state,
    stopped: state.stopped.filter((id) => id !== sourceId),
    included: [...new Set([...(state.included ?? []), sourceId])],
    lastSync: null,
  });
  await syncPhoneAlbums();
  let record = (await readState(who.scope)).mirrors[sourceId];
  // A sync already running when this was asked started without it: once more.
  if (!record) {
    await syncPhoneAlbums();
    record = (await readState(who.scope)).mirrors[sourceId];
  }
  return record?.albumId ?? null;
}

/** For a phone folder's screen: its Platen album if it is mirrored, and whether the person stopped it. */
export async function folderMirror(sourceId: string): Promise<{ albumId: string | null; stopped: boolean }> {
  const who = await readScope();
  if (!who) return { albumId: null, stopped: false };
  const state = await readState(who.scope);
  return { albumId: state.mirrors[sourceId]?.albumId ?? null, stopped: state.stopped.includes(sourceId) };
}

/** Phone albums that have a Platen album: the Albums tab shows them there, not under On this phone. */
export async function mirroredFolderIds(): Promise<Set<string>> {
  const who = await readScope();
  if (!who || !(await isMirroringOn())) return new Set();
  const state = await readState(who.scope);
  return new Set(
    Object.entries(state.mirrors)
      .filter(([, record]) => record.albumId !== null)
      .map(([id]) => id),
  );
}

/** Mirrors again every phone album that was stopped, from the next sync. */
export async function resumeStoppedMirrors(): Promise<void> {
  const who = await readScope();
  if (!who) return;
  const state = await readState(who.scope);
  await writeState({ ...state, stopped: [], lastSync: null });
}

/** For an album's screen: whether it mirrors an album on this phone, and what of it is not in Platen yet. */
export async function mirrorDetails(
  album: Album,
): Promise<{ thisPhone: boolean; phoneTitle: string | null; pending: string[] } | null> {
  if (!album.mirror) return null;
  const [deviceId, who, { links }] = await Promise.all([getDeviceId(), readScope(), getGalleryLinks()]);
  if (album.mirror.deviceId !== deviceId || !who) return { thisPhone: false, phoneTitle: null, pending: [] };
  const record = (await readState(who.scope)).mirrors[album.mirror.sourceId];
  return { thisPhone: true, phoneTitle: record?.title ?? null, pending: pendingPhoneIds(record, links) };
}

/** For the Backup screen. */
export async function getMirrorStatus(): Promise<{
  on: boolean;
  /** Phone albums with a Platen album. */
  mirrored: number;
  /** Phone photos in them still waiting for backup. */
  pendingPhotos: number;
  stopped: number;
  lastSync: string | null;
}> {
  const [on, who, { links }] = await Promise.all([isMirroringOn(), readScope(), getGalleryLinks()]);
  if (!who) return { on, mirrored: 0, pendingPhotos: 0, stopped: 0, lastSync: null };
  const state = await readState(who.scope);
  const records = Object.values(state.mirrors).filter((record) => record.albumId !== null);
  return {
    on,
    mirrored: records.length,
    pendingPhotos: records.reduce((sum, record) => sum + pendingPhoneIds(record, links).length, 0),
    stopped: state.stopped.length,
    lastSync: state.lastSync,
  };
}
