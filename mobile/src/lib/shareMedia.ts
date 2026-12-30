import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import type { Asset } from '../types';
import type { MediaAuth } from './mediaSource';
import { canShareMany, shareUris } from './nativeMedia';
import { unlockHeaders } from './unlocks';

/**
 * Hands a photo or video to another app (Messages, WhatsApp, email…) through
 * the system share sheet.
 *
 * The share sheet takes a file on the phone. A photo the phone already has is
 * shared from there; one only on the server is downloaded first, at full
 * quality, into the cache, which Android clears when it needs the room.
 *
 * Several at once go through the app's own module (expo-sharing takes one).
 */

const SHARE_DIR = `${FileSystem.cacheDirectory}share/`;

function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_') || 'photo';
}

async function phoneFile(asset: Asset): Promise<string | null> {
  if (!asset.local) return null;
  try {
    const info = await MediaLibrary.getAssetInfoAsync(asset.local.id);
    return info.localUri ?? asset.local.uri;
  } catch {
    return asset.local.uri;
  }
}

/** The full-quality original from the server, into the cache. */
export async function downloadOriginal(asset: Asset, auth: MediaAuth): Promise<string> {
  // A folder each, so two photos both called IMG_0001.jpg do not overwrite each other.
  const dir = `${SHARE_DIR}${asset.id}/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const target = `${dir}${safeName(asset.originalFilename)}`;
  const result = await FileSystem.downloadAsync(`${auth.base}/api/assets/${asset.id}/original`, target, {
    headers: { Authorization: `Bearer ${auth.token}`, ...unlockHeaders() },
  });
  if (result.status !== 200) throw new Error(`The server returned ${result.status}.`);
  return result.uri;
}

/** Some media folders are outside what the share sheet may read; a cached copy always works. */
async function copyToCache(uri: string, name: string, folder = 'phone'): Promise<string> {
  const dir = `${SHARE_DIR}${folder}/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const target = `${dir}${safeName(name)}`;
  await FileSystem.copyAsync({ from: uri, to: target });
  return target;
}

/** The media library's own address for a phone photo, which it lets other apps read. */
function phoneUri(asset: Asset): string {
  return `content://media/external/${asset.type === 'video' ? 'video' : 'images'}/media/${asset.local!.id}`;
}

function mimeTypeFor(assets: Asset[]): string {
  if (assets.length === 1 && !assets[0]!.mimeType.includes('*')) return assets[0]!.mimeType;
  if (assets.every((asset) => asset.type === 'image')) return 'image/*';
  if (assets.every((asset) => asset.type === 'video')) return 'video/*';
  return '*/*';
}

/** Runs `task` over `items`, a few at a time, keeping their order. */
async function mapFew<T, R>(items: T[], task: (item: T, index: number) => Promise<R>, limit = 4): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]!, index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Shares one or more photos and videos together, through the share sheet. */
export async function shareAssets(assets: Asset[], auth: MediaAuth | null): Promise<void> {
  if (assets.length === 0) return;
  if (!canShareMany()) {
    if (assets.length > 1) throw new Error('Sharing several at once needs the latest version of the app.');
    return shareAsset(assets[0]!, auth);
  }
  if (assets.some((asset) => !asset.local) && !auth?.token) {
    throw new Error('Connect to your server to share photos that are not on this phone.');
  }

  const fromServer = async (asset: Asset) => FileSystem.getContentUriAsync(await downloadOriginal(asset, auth!));
  const mimeType = mimeTypeFor(assets);
  const uris = await mapFew(assets, async (asset) => (asset.local ? phoneUri(asset) : fromServer(asset)));
  try {
    await shareUris(uris, mimeType);
  } catch {
    // A phone that will not pass on its media library's addresses still
    // shares copies from the cache.
    const copies = await mapFew(assets, async (asset, index) => {
      if (!asset.local) return uris[index]!;
      const onPhone = (await phoneFile(asset)) ?? asset.local.uri;
      return FileSystem.getContentUriAsync(await copyToCache(onPhone, asset.originalFilename, asset.local.id));
    });
    await shareUris(copies, mimeType);
  }
}

export async function shareAsset(asset: Asset, auth: MediaAuth | null): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this phone.');

  const mimeType = asset.mimeType.includes('*') ? undefined : asset.mimeType;
  const onPhone = await phoneFile(asset);

  if (onPhone) {
    try {
      await Sharing.shareAsync(onPhone, { mimeType });
      return;
    } catch {
      await Sharing.shareAsync(await copyToCache(onPhone, asset.originalFilename), { mimeType });
      return;
    }
  }

  if (!auth?.token) throw new Error('Connect to your server to share a photo that is not on this phone.');
  await Sharing.shareAsync(await downloadOriginal(asset, auth), { mimeType });
}
