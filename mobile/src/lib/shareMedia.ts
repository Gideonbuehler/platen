import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import type { Asset } from '../types';
import type { MediaAuth } from './mediaSource';

/**
 * Hands a photo or video to another app (Messages, WhatsApp, email…) through
 * the system share sheet.
 *
 * The share sheet takes a file on the phone. A photo the phone already has is
 * shared from there; one only on the server is downloaded first, at full
 * quality, into the cache, which Android clears when it needs the room.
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

async function downloadOriginal(asset: Asset, auth: MediaAuth): Promise<string> {
  await FileSystem.makeDirectoryAsync(SHARE_DIR, { intermediates: true }).catch(() => {});
  const target = `${SHARE_DIR}${safeName(asset.originalFilename)}`;
  const result = await FileSystem.downloadAsync(`${auth.base}/api/assets/${asset.id}/original`, target, {
    headers: { Authorization: `Bearer ${auth.token}` },
  });
  if (result.status !== 200) throw new Error(`The server returned ${result.status}.`);
  return result.uri;
}

/** Some media folders are outside what the share sheet may read; a cached copy always works. */
async function copyToCache(uri: string, name: string): Promise<string> {
  await FileSystem.makeDirectoryAsync(SHARE_DIR, { intermediates: true }).catch(() => {});
  const target = `${SHARE_DIR}${safeName(name)}`;
  await FileSystem.copyAsync({ from: uri, to: target });
  return target;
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
