import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import { getAccessToken, getServerUrl } from './api';
import { getDeviceId, rememberUpload } from './backup';

/**
 * Where an edited photo goes. The original is never touched; the edit is a
 * new photo next to it.
 *
 * - Edited from a photo on this phone: saved to the phone, as a gallery app
 *   would, and sent to Platen straight away when it can be.
 * - Edited from a photo only in Platen: sent to Platen, and kept on the phone
 *   only if Platen cannot be reached, so the edit is not lost.
 *
 * Platen is told which photo it was edited from, so the copy keeps the
 * original's date (and sits next to it), camera and place, which the edited
 * file no longer carries.
 */

export interface EditedFrom {
  /** Platen's copy of the original, if it has one. */
  serverId: string | null;
  /** The original is on this phone. */
  onPhone: boolean;
  takenAt: string;
  filename: string;
  /** A trimmed video rather than an edited photo. */
  video?: boolean;
}

export interface SavedEdit {
  onPhone: boolean;
  inPlaten: boolean;
}

function editedName(filename: string, video = false): string {
  const base = filename.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_') || (video ? 'video' : 'photo');
  return video ? `${base}-trimmed.mp4` : `${base}-edited.jpg`;
}

async function upload(fileUri: string, from: EditedFrom, phoneId: string | null): Promise<string | null> {
  const [base, token, deviceId] = await Promise.all([getServerUrl(), getAccessToken(), getDeviceId()]);
  if (!base || !token) return null;
  try {
    const parameters: Record<string, string> = { takenAt: from.takenAt };
    if (from.serverId) parameters.editedFrom = from.serverId;
    if (phoneId) {
      parameters.deviceId = deviceId;
      parameters.deviceAssetId = phoneId;
    }
    const result = await FileSystem.uploadAsync(`${base}/api/assets/upload`, fileUri, {
      httpMethod: 'POST',
      uploadType: FileSystem.FileSystemUploadType.MULTIPART,
      fieldName: 'file',
      mimeType: from.video ? 'video/mp4' : 'image/jpeg',
      parameters,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (result.status < 200 || result.status >= 300) return null;
    return (JSON.parse(result.body) as { asset?: { id?: string } }).asset?.id ?? null;
  } catch {
    return null;
  }
}

async function saveToPhone(fileUri: string): Promise<string> {
  const permission = await MediaLibrary.requestPermissionsAsync();
  if (!permission.granted && permission.accessPrivileges !== 'limited') {
    throw new Error('Platen needs access to your photos to save the edited copy.');
  }
  const created = await MediaLibrary.createAssetAsync(fileUri);
  return created.id;
}

export async function saveEditedCopy(editedUri: string, from: EditedFrom): Promise<SavedEdit> {
  // The editor's output has a random name; the copy is named after the original.
  const dir = `${FileSystem.cacheDirectory}edits/${Date.now()}/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  const named = `${dir}${editedName(from.filename, from.video)}`;
  await FileSystem.moveAsync({ from: editedUri, to: named });

  try {
    if (from.onPhone) {
      const phoneId = await saveToPhone(named);
      const assetId = await upload(named, from, phoneId);
      if (assetId) await rememberUpload(phoneId, assetId);
      return { onPhone: true, inPlaten: assetId !== null };
    }

    const assetId = await upload(named, from, null);
    if (assetId) return { onPhone: false, inPlaten: true };
    // Platen could not take it: keep the edit on the phone rather than lose it.
    await saveToPhone(named);
    return { onPhone: true, inPlaten: false };
  } finally {
    await FileSystem.deleteAsync(dir, { idempotent: true }).catch(() => {});
  }
}
