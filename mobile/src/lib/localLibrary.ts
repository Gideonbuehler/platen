import AsyncStorage from '@react-native-async-storage/async-storage';
import * as MediaLibrary from 'expo-media-library';
import { Platform } from 'react-native';
import type { Asset } from '../types';
import { orderFolders } from './folderOrder';
import type { LocalItem } from './gallery';
import { phoneCaptureTime } from './captureTime';

/**
 * The phone's own photos and videos, for the gallery, and a saved copy of the
 * server's timeline so the gallery still has something to show offline.
 */

/** Whether the gallery may read the photo library, asking once if it can. */
export async function canReadLibrary(ask: boolean): Promise<boolean> {
  const current = await MediaLibrary.getPermissionsAsync();
  // "Selected photos only" (Android 14+) still lets the gallery show those.
  if (current.granted || current.accessPrivileges === 'limited') return true;
  if (!ask || !current.canAskAgain) return false;
  const requested = await MediaLibrary.requestPermissionsAsync();
  return requested.granted || requested.accessPrivileges === 'limited';
}

/**
 * iPhone only: with "Selected photos" access, iOS refuses to list the albums or
 * to read what is in one, so the gallery's folders (and sharing them) need
 * access to all photos. Android hands over what was picked, albums included.
 */
export async function foldersNeedFullAccess(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  try {
    return (await MediaLibrary.getPermissionsAsync()).accessPrivileges === 'limited';
  } catch {
    return false;
  }
}

function toLocalItem(asset: MediaLibrary.Asset): LocalItem {
  const isVideo = asset.mediaType === MediaLibrary.MediaType.video;
  // Some files carry no creation time (or a 1970 zero); the modification time
  // is the next best, and with neither, now, rather than the bottom of 1970.
  const taken = phoneCaptureTime(asset.creationTime, asset.modificationTime) ?? Date.now();
  return {
    id: asset.id,
    uri: asset.uri,
    filename: asset.filename,
    type: isVideo ? 'video' : 'image',
    width: asset.width,
    height: asset.height,
    durationMs: isVideo && asset.duration ? Math.round(asset.duration * 1000) : null,
    takenAt: new Date(taken).toISOString(),
  };
}

/**
 * Every photo and video on the phone, newest first.
 *
 * Read a page at a time, handing over the list so far after each, so the
 * newest photos show while the rest of a big library is still being read.
 */
export async function readLocalLibrary(
  onProgress: (items: LocalItem[]) => void,
  signal: { cancelled: boolean },
  /** One folder (a media library album) instead of everything. */
  album?: string,
): Promise<LocalItem[]> {
  const all: LocalItem[] = [];
  let after: string | undefined;
  let hasNextPage = true;

  while (hasNextPage && !signal.cancelled) {
    const page = await MediaLibrary.getAssetsAsync({
      mediaType: [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video],
      first: 500,
      after,
      album,
      sortBy: [[MediaLibrary.SortBy.creationTime, false]],
    });
    for (const asset of page.assets) all.push(toLocalItem(asset));
    if (!signal.cancelled) onProgress([...all]);
    after = page.endCursor;
    hasNextPage = page.hasNextPage;
  }
  return all;
}

/** The phone's newest photos and videos, for a viewer opened from outside the app. */
export async function readRecentLocal(count: number): Promise<LocalItem[]> {
  const page = await MediaLibrary.getAssetsAsync({
    mediaType: [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video],
    first: count,
    sortBy: [[MediaLibrary.SortBy.creationTime, false]],
  });
  return page.assets.map(toLocalItem);
}

/** A phone photo found by id, for a viewer opened without the grid's list. */
export async function readLocalItem(id: string): Promise<LocalItem | null> {
  try {
    const asset = await MediaLibrary.getAssetInfoAsync(id);
    return asset ? toLocalItem(asset) : null;
  } catch {
    return null;
  }
}

// --- the phone's folders ------------------------------------------------------

/** A folder on the phone (Camera, Screenshots, WhatsApp Images…), as an album. */
export interface PhoneFolder {
  id: string;
  title: string;
  count: number;
  /** Its newest photo. */
  coverUri: string | null;
  /** One of an iPhone's built-in albums (Recents, Favorites…), not one the person made. */
  smart: boolean;
}

export async function readPhoneFolders(): Promise<PhoneFolder[]> {
  if (!(await canReadLibrary(false)) || (await foldersNeedFullAccess())) return [];
  // An iPhone lists only the albums people made unless asked for the built-in
  // ones too (Screenshots, Favorites, Selfies, Videos…), where Android's
  // folders (Camera, Screenshots…) already come with everything.
  const albums = await MediaLibrary.getAlbumsAsync({ includeSmartAlbums: Platform.OS === 'ios' });
  const folders = await Promise.all(
    albums
      .filter((album) => album.assetCount > 0)
      .map(async (album) => {
        const page = await MediaLibrary.getAssetsAsync({
          album,
          first: 1,
          mediaType: [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video],
          sortBy: [[MediaLibrary.SortBy.creationTime, false]],
        });
        return {
          id: album.id,
          title: album.title,
          count: album.assetCount,
          coverUri: page.assets[0]?.uri ?? null,
          smart: album.type === 'smartAlbum',
        };
      }),
  );
  return orderFolders(folders.filter((folder) => folder.coverUri !== null));
}

// --- the server timeline, saved for offline ---------------------------------

const TIMELINE_KEY = 'platen.gallery.timeline';
/** The newest this many: enough to browse offline, small enough to store. */
const SAVED_ITEMS = 800;

interface SavedTimeline {
  /** Server address and account it came from, so a switch never shows another's photos. */
  scope: string;
  items: Asset[];
}

export async function saveTimeline(scope: string, items: Asset[]): Promise<void> {
  const saved: SavedTimeline = {
    scope,
    // Server photos only, without the phone's files attached.
    items: items.slice(0, SAVED_ITEMS).map(({ local: _local, ...asset }) => asset),
  };
  try {
    await AsyncStorage.setItem(TIMELINE_KEY, JSON.stringify(saved));
  } catch {
    // Storage full: offline browsing just has less to show.
  }
}

export async function loadSavedTimeline(scope: string): Promise<Asset[]> {
  try {
    const raw = await AsyncStorage.getItem(TIMELINE_KEY);
    if (!raw) return [];
    const saved = JSON.parse(raw) as SavedTimeline;
    return saved.scope === scope ? saved.items : [];
  } catch {
    return [];
  }
}
