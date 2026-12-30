import type { ImageSource } from 'expo-image';
import { unlockHeaders, unlockQuery } from './unlocks';

/**
 * Image sources for the server's media routes.
 *
 * The sign-in token travels in a header rather than the URL, and the cache key
 * leaves it out. A token lasts an hour; with it in the address, every refresh
 * changed every thumbnail's URL, so the image cache missed on everything and
 * the whole grid downloaded again. Worse, a screen that read the token once
 * kept asking with a dead one, and the server refused each new thumbnail.
 *
 * Kept free of React Native imports so it can be unit-tested.
 */

export interface MediaAuth {
  base: string;
  token: string;
}

/** `path` is under /api, e.g. `/assets/<id>/thumbnail`. */
export function mediaSource(
  auth: MediaAuth | null,
  path: string,
  version?: string,
): ImageSource | undefined {
  if (!auth) return undefined;
  const query = version ? `?v=${encodeURIComponent(version)}` : '';
  return {
    uri: `${auth.base}/api${path}${query}`,
    headers: { Authorization: `Bearer ${auth.token}`, ...unlockHeaders() },
    cacheKey: `${auth.base}/api${path}${query}`,
  };
}

/**
 * For the video player, which cannot send headers: the token rides in the
 * query string, which the server accepts on media routes.
 */
export function mediaQueryUrl(auth: MediaAuth | null, path: string): string | null {
  if (!auth) return null;
  return `${auth.base}/api${path}?token=${encodeURIComponent(auth.token)}${unlockQuery()}`;
}
