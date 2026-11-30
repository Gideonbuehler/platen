import { LOCAL_ID_PREFIX } from './gallery';

/**
 * Where a photo another app hands over should open.
 *
 * One from the phone's own media library (the camera's thumbnail, mostly)
 * opens in the full viewer, among the phone's other photos, so swiping works.
 * Anything else (a WhatsApp attachment, a file in Downloads) opens on its own.
 *
 * Kept free of React Native imports so it can be unit-tested.
 */
const MEDIA_LIBRARY = /^content:\/\/media\/[^/]+\/(?:images|video)\/media\/(\d+)(?:[?#].*)?$/i;

export function routeForOpenedFile(uri: string): string {
  const match = MEDIA_LIBRARY.exec(uri);
  if (match) return `/photo/${LOCAL_ID_PREFIX}${match[1]}?from=${encodeURIComponent(uri)}`;
  return `/open?uri=${encodeURIComponent(uri)}`;
}
