import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { api, ApiError } from './api';
import { backupNow, getBlockedReason, getGalleryLinks } from './backup';
import { chunk, planFolderSync } from './folderAlbumPlan';
import { canReadLibrary, readLocalLibrary } from './localLibrary';

/**
 * A folder on the phone (Camera, Screenshots, WhatsApp Images…) turned into an
 * album in Platen, so it can be shared like any other.
 *
 * The folder keeps feeding the album: photos that join it later (a new photo
 * in Camera) are sent to the server and added to the album, by the same runs
 * that keep shared albums current (when the app opens, and in the background).
 * It goes one way. A photo deleted from the phone stays in the album, and one
 * taken out of the album is not put back.
 *
 * Once linked, the folder no longer shows under "On this phone": it is in
 * Platen, under its own name.
 */

const KEY = 'platen.folderAlbums';
/** Photos added to an album in one request. */
const ADD_BATCH = 1000;
/** Photos sent to the server in one go, between which the album is brought up to date. */
const UPLOAD_BATCH = 10;
/** The most one background or app-opening run uploads: the next run carries on. */
const DEFAULT_MAX_UPLOADS = 40;

export interface FolderLink {
  /** The Platen album it feeds. */
  albumId: string;
  name: string;
  /** Phone ids already put in the album. */
  synced: string[];
}

export async function readFolderLinks(): Promise<Record<string, FolderLink>> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Record<string, FolderLink>) : {};
  } catch {
    return {};
  }
}

/** Changes one folder's link (null removes it), reading what is stored just before, so runs never overwrite each other. */
async function updateLink(folderId: string, change: (current: FolderLink | undefined) => FolderLink | null): Promise<void> {
  const links = await readFolderLinks();
  const next = change(links[folderId]);
  if (next) links[folderId] = next;
  else delete links[folderId];
  await AsyncStorage.setItem(KEY, JSON.stringify(links));
}

/** The folders that have become Platen albums, so the Albums tab leaves them out of "On this phone". */
export async function linkedFolderIds(): Promise<Set<string>> {
  return new Set(Object.keys(await readFolderLinks()));
}

/** The folder an album is fed by, if it is one. */
export async function folderLinkForAlbum(albumId: string): Promise<{ folderId: string; name: string } | null> {
  const found = Object.entries(await readFolderLinks()).find(([, link]) => link.albumId === albumId);
  return found ? { folderId: found[0], name: found[1].name } : null;
}

/** Stops feeding the album: the folder shows under "On this phone" again, and the album stays as it is. */
export async function unlinkFolder(folderId: string): Promise<void> {
  await updateLink(folderId, () => null);
}

// --- what a run is doing, for the album to say ----------------------------------

export interface FolderSyncStatus {
  /** The album being filled from its folder, or null when nothing is running. */
  albumId: string | null;
  /** Photos sent so far, and how many there are to send. */
  done: number;
  total: number;
}

const IDLE: FolderSyncStatus = { albumId: null, done: 0, total: 0 };
let status = IDLE;
const listeners = new Set<() => void>();

function setStatus(next: FolderSyncStatus): void {
  status = next;
  listeners.forEach((listener) => listener());
}

export function useFolderSyncStatus(): FolderSyncStatus {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => status,
  );
}

// --- making and feeding the albums -------------------------------------------------

/**
 * Makes a Platen album of a phone folder (or finds the one it already is), and
 * starts filling it: what Platen already has goes in at once, the rest is sent
 * to the server and added as it arrives (see syncFolderAlbums). Resolves the
 * album's id without waiting for that.
 */
export async function shareFolder(folder: { id: string; title: string }): Promise<{ albumId: string }> {
  const existing = (await readFolderLinks())[folder.id];
  if (existing) {
    void syncFolderAlbums({ maxUploads: Infinity }).catch(() => {});
    return { albumId: existing.albumId };
  }
  const album = await api.createAlbum(folder.title);
  await updateLink(folder.id, () => ({ albumId: album.id, name: folder.title, synced: [] }));
  void syncFolderAlbums({ maxUploads: Infinity }).catch(() => {});
  return { albumId: album.id };
}

let running: Promise<number> | null = null;

/**
 * Brings every linked album up to date with its folder. Resolves how many
 * photos were added. One run at a time; asked while one is going, it waits its
 * turn.
 *
 * Photos Platen lacks are sent to the server only when the backup settings
 * allow it (Wi-Fi only, charging only), at most `maxUploads` a run; the ones it
 * already has are added regardless.
 */
export async function syncFolderAlbums(options: { maxUploads?: number } = {}): Promise<number> {
  while (running) await running.catch(() => {});
  running = doSync(options.maxUploads ?? DEFAULT_MAX_UPLOADS).finally(() => {
    running = null;
    setStatus(IDLE);
  });
  return running;
}

async function doSync(maxUploads: number): Promise<number> {
  const links = await readFolderLinks();
  if (Object.keys(links).length === 0 || !(await canReadLibrary(false))) return 0;

  let added = 0;
  let budget = maxUploads;
  for (const [folderId, link] of Object.entries(links)) {
    try {
      const items = await readLocalLibrary(() => {}, { cancelled: false }, folderId);
      const phoneIds = items.map((item) => item.id);
      setStatus({ albumId: link.albumId, done: 0, total: 0 });

      // What Platen already has goes in the album straight away.
      added += await addReady(folderId, phoneIds);

      // The rest is sent, a few at a time, each few joining the album as it arrives.
      const { links: sent } = await getGalleryLinks();
      const todo = planFolderSync(phoneIds, sent, new Set((await readFolderLinks())[folderId]?.synced ?? []))
        .toUpload.slice(0, budget);
      if (todo.length > 0 && (await getBlockedReason().catch(() => 'unknown')) === null) {
        let done = 0;
        setStatus({ albumId: link.albumId, done, total: todo.length });
        for (const batch of chunk(todo, UPLOAD_BATCH)) {
          try {
            await backupNow(batch);
          } catch {
            // A file that cannot be sent (offline, gone) stops this folder for now.
            break;
          }
          budget -= batch.length;
          done += batch.length;
          added += await addReady(folderId, phoneIds);
          setStatus({ albumId: link.albumId, done, total: todo.length });
        }
      }
    } catch (err) {
      // The album was deleted, or this account lost it: nothing left to feed.
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) await unlinkFolder(folderId);
      // Anything else (offline, a read that failed): next run.
    }
  }
  return added;
}

/** Puts the folder's photos that Platen has, and the album lacks, in the album. Resolves how many. */
async function addReady(folderId: string, phoneIds: string[]): Promise<number> {
  const link = (await readFolderLinks())[folderId];
  if (!link) return 0;
  const { links: sent } = await getGalleryLinks();
  const { toAdd } = planFolderSync(phoneIds, sent, new Set(link.synced));
  if (toAdd.length === 0) return 0;

  let added = 0;
  for (const batch of chunk(toAdd, ADD_BATCH)) {
    await api.addToAlbum(link.albumId, batch.map((entry) => entry.serverId));
    added += batch.length;
    await updateLink(folderId, (current) =>
      current ? { ...current, synced: [...current.synced, ...batch.map((entry) => entry.phoneId)] } : null,
    );
  }
  return added;
}
