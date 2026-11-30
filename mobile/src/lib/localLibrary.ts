import AsyncStorage from '@react-native-async-storage/async-storage';
import * as MediaLibrary from 'expo-media-library';
import type { Asset } from '../types';
import type { LocalItem } from './gallery';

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

function toLocalItem(asset: MediaLibrary.Asset): LocalItem {
  const isVideo = asset.mediaType === MediaLibrary.MediaType.video;
  // Some files carry no creation time; the modification time is the next best.
  const taken = asset.creationTime || asset.modificationTime;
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
): Promise<LocalItem[]> {
  const all: LocalItem[] = [];
  let after: string | undefined;
  let hasNextPage = true;

  while (hasNextPage && !signal.cancelled) {
    const page = await MediaLibrary.getAssetsAsync({
      mediaType: [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video],
      first: 500,
      after,
      sortBy: [[MediaLibrary.SortBy.creationTime, false]],
    });
    for (const asset of page.assets) all.push(toLocalItem(asset));
    if (!signal.cancelled) onProgress([...all]);
    after = page.endCursor;
    hasNextPage = page.hasNextPage;
  }
  return all;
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
