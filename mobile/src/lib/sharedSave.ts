import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import { api, getAccessToken, getServerUrl } from './api';
import { rememberSavedCopies } from './backup';
import { phoneFolderName, toSave } from './sharedSavePlan';
import type { Asset } from '../types';
import { unlockHeaders } from './unlocks';

/**
 * Photos from shared albums, saved to this phone's gallery: by hand, one or
 * all of an album's, or by themselves as people add them, for the albums
 * where that is turned on.
 *
 * Each goes in at full quality (the original), in a phone album named after
 * the shared one, and is remembered as already in Platen, so backup does not
 * send someone else's photo back to the server as yours.
 */

const KEY = 'platen.sharedAutoSave';

interface AutoSave {
  /** Your account, so a background run knows which photos are yours already. */
  self: string;
  albums: Record<string, { name: string; saved: string[] }>;
}

async function readPrefs(): Promise<AutoSave | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as AutoSave) : null;
  } catch {
    return null;
  }
}

async function writePrefs(prefs: AutoSave): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(prefs));
}

/**
 * Saves these to the phone's gallery, in an album of that name. Resolves how
 * many were saved; one that fails is skipped rather than stopping the rest.
 */
export async function saveToPhone(
  assets: Asset[],
  albumName: string,
  onProgress?: (done: number, total: number) => void,
): Promise<{ saved: string[]; failed: number }> {
  const permission = await MediaLibrary.requestPermissionsAsync();
  if (!permission.granted) throw new Error('Allow Platen to add photos to your gallery first.');
  const [base, token] = await Promise.all([getServerUrl(), getAccessToken()]);
  if (!base || !token) throw new Error('Connect to your server first.');

  const folder = phoneFolderName(albumName);
  let phoneAlbum = await MediaLibrary.getAlbumAsync(folder).catch(() => null);
  const saved: string[] = [];
  const links: Record<string, string> = {};
  let failed = 0;

  for (const [index, asset] of assets.entries()) {
    const safeName = asset.originalFilename.replace(/[^\w.-]+/g, '_') || `${asset.id}.jpg`;
    const download = `${FileSystem.cacheDirectory}shared-${asset.id}-${safeName}`;
    try {
      const result = await FileSystem.downloadAsync(`${base}/api/assets/${asset.id}/original`, download, {
        headers: { Authorization: `Bearer ${token}`, ...unlockHeaders() },
      });
      if (result.status !== 200) throw new Error(`The server answered ${result.status}`);
      const created = await MediaLibrary.createAssetAsync(result.uri);
      if (phoneAlbum) await MediaLibrary.addAssetsToAlbumAsync([created], phoneAlbum, false);
      else phoneAlbum = await MediaLibrary.createAlbumAsync(folder, created, false);
      links[created.id] = asset.id;
      saved.push(asset.id);
    } catch {
      failed++;
    } finally {
      void FileSystem.deleteAsync(download, { idempotent: true }).catch(() => {});
      onProgress?.(index + 1, assets.length);
    }
  }
  await rememberSavedCopies(links);
  return { saved, failed };
}

/** Whether new photos in this album save to the phone by themselves. */
export async function isAutoSaving(albumId: string): Promise<boolean> {
  return !!(await readPrefs())?.albums[albumId];
}

/**
 * Turns saving new photos to the phone on or off for an album. Turning it on
 * counts `alreadyThere` as saved, so only what is added from now on comes in
 * (save them by hand if wanted).
 */
export async function setAutoSaving(
  albumId: string,
  albumName: string,
  self: string,
  on: boolean,
  alreadyThere: string[] = [],
): Promise<void> {
  const prefs = (await readPrefs()) ?? { self, albums: {} };
  prefs.self = self;
  if (on) prefs.albums[albumId] = { name: albumName, saved: alreadyThere };
  else delete prefs.albums[albumId];
  await writePrefs(prefs);
}

/** Notes these as saved for an album that saves by itself, so it does not save them again. */
export async function markSaved(albumId: string, ids: string[]): Promise<void> {
  const prefs = await readPrefs();
  const album = prefs?.albums[albumId];
  if (!prefs || !album) return;
  album.saved = [...new Set([...album.saved, ...ids])];
  await writePrefs(prefs);
}

let running: Promise<number> | null = null;

/**
 * Saves what is new in the albums that save by themselves: photos others
 * added since last time. On Wi-Fi only, since these are full-size originals.
 * Resolves how many were saved.
 */
export function runAutoSave(): Promise<number> {
  running ??= (async () => {
    try {
      const prefs = await readPrefs();
      if (!prefs || Object.keys(prefs.albums).length === 0) return 0;
      const network = await NetInfo.fetch();
      const unmetered =
        network.type === 'wifi' ||
        network.type === 'ethernet' ||
        (network.details as { isConnectionExpensive?: boolean } | null)?.isConnectionExpensive === false;
      if (!network.isConnected || !unmetered) return 0;

      let total = 0;
      for (const [albumId, album] of Object.entries(prefs.albums)) {
        let assets: Asset[];
        try {
          assets = (await api.albumAssets(albumId)).items;
        } catch (err) {
          // Left, or taken out of it: nothing more to save from there.
          const status = (err as { status?: number }).status;
          if (status === 403 || status === 404) await setAutoSaving(albumId, album.name, prefs.self, false);
          continue;
        }
        const wanted = toSave(assets, prefs.self, album.saved);
        if (wanted.length === 0) continue;
        const { saved } = await saveToPhone(wanted, album.name);
        await markSaved(albumId, saved);
        total += saved.length;
      }
      return total;
    } catch {
      return 0;
    } finally {
      running = null;
    }
  })();
  return running;
}
