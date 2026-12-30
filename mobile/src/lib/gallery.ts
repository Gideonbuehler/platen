import type { Asset } from '../types';

/**
 * The timeline as a gallery: the server's photos and the phone's own, as one
 * list.
 *
 * - A photo on both shows once, as the server's, but displays the phone's
 *   file: instant, full quality, and still there offline.
 * - A photo only on the phone shows with `local.backedUp` false until a backup
 *   run takes it.
 * - Offline, every photo on the phone shows, next to whatever the server list
 *   last held.
 *
 * Kept free of React Native imports so it can be unit-tested.
 */

/** A photo or video in the phone's media library, as the gallery needs it. */
export interface LocalItem {
  id: string;
  uri: string;
  filename: string;
  type: 'image' | 'video';
  width: number;
  height: number;
  durationMs: number | null;
  /** ISO time it was taken (the library's creation time). */
  takenAt: string;
}

export const LOCAL_ID_PREFIX = 'local-';

export function isLocalOnly(asset: Asset): boolean {
  return asset.id.startsWith(LOCAL_ID_PREFIX);
}

/** A phone-only photo in the shape the grid and viewer already take. */
export function localToAsset(item: LocalItem, backedUp: boolean): Asset {
  return {
    id: `${LOCAL_ID_PREFIX}${item.id}`,
    ownerId: '',
    type: item.type,
    originalFilename: item.filename,
    mimeType: item.type === 'video' ? 'video/*' : 'image/*',
    fileSize: 0,
    width: item.width || null,
    height: item.height || null,
    durationMs: item.durationMs,
    takenAt: item.takenAt,
    takenAtOffset: null,
    isFavorite: false,
    isArchived: false,
    deletedAt: null,
    thumbStatus: 'ready',
    checksum: '',
    exif: null,
    createdAt: item.takenAt,
    updatedAt: item.takenAt,
    local: { id: item.id, uri: item.uri, backedUp },
  };
}

export interface GalleryInput {
  /** Server timeline loaded so far, newest first. */
  server: Asset[];
  /** No more server pages to load. */
  serverComplete: boolean;
  /** False when the server could not be reached and `server` is a saved copy (or empty). */
  online: boolean;
  /** The phone's photos, newest first. */
  local: LocalItem[];
  /** Phone media id → server asset id, for the ones whose server copy is known. */
  links: Record<string, string>;
  /** Phone media ids a backup run has already sent. */
  backedUp: ReadonlySet<string>;
  /** Phone media ids whose Platen copy is behind a password: left out. */
  locked?: ReadonlySet<string>;
}

export function mergeGallery({ server, serverComplete, online, local, links, backedUp, locked }: GalleryInput): Asset[] {
  const localById = new Map(local.map((item) => [item.id, item]));
  const localForServer = new Map<string, LocalItem>();
  for (const [localId, assetId] of Object.entries(links)) {
    const item = localById.get(localId);
    if (item) localForServer.set(assetId, item);
  }

  const shownViaServer = new Set<string>();
  const serverItems = server.map((asset) => {
    const item = localForServer.get(asset.id);
    if (!item) return asset;
    shownViaServer.add(item.id);
    return { ...asset, local: { id: item.id, uri: item.uri, backedUp: true } };
  });

  // Online, a phone photo older than the server pages loaded so far waits for
  // its page, so it does not sit at the bottom out of order in the meantime.
  // Offline there are no more pages coming.
  const oldestLoaded = server.length > 0 ? time(server[server.length - 1]!) : null;
  const waitForServer = online && !serverComplete && oldestLoaded !== null;

  const localItems: Asset[] = [];
  for (const item of local) {
    if (shownViaServer.has(item.id) || locked?.has(item.id)) continue;
    const linked = item.id in links;
    const sent = backedUp.has(item.id) || linked;
    // Online, the server's copy stands for anything backed up. Where that copy
    // is known but not in the list yet (just uploaded, or on a later page), the
    // phone's file stands in for it until it is.
    if (online && sent && !linked) continue;
    if (waitForServer && Date.parse(item.takenAt) < oldestLoaded!) continue;
    localItems.push(localToAsset(item, sent));
  }

  return mergeNewestFirst(serverItems, localItems);
}

/** Compared as instants: the server and the phone may format the same time differently. */
function time(asset: Pick<Asset, 'takenAt'>): number {
  return Date.parse(asset.takenAt);
}

/** Merges two newest-first lists into one, keeping each list's own order. */
function mergeNewestFirst(a: Asset[], b: Asset[]): Asset[] {
  if (b.length === 0) return a;
  if (a.length === 0) return b;
  const out: Asset[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (time(a[i]!) >= time(b[j]!)) out.push(a[i++]!);
    else out.push(b[j++]!);
  }
  while (i < a.length) out.push(a[i++]!);
  while (j < b.length) out.push(b[j++]!);
  return out;
}
