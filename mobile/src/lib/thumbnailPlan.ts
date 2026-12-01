import type { Asset } from '../types';
import { LOCAL_ID_PREFIX } from './gallery';

/**
 * The most thumbnails fetched ahead. At about 20 KB each this is around a
 * hundred megabytes, well inside the phone's image cache, so fetching more
 * would only push out the ones fetched first.
 */
export const WARM_LIMIT = 5000;

/**
 * Which photos to fetch thumbnails for ahead of time, in order: the newest
 * first, since that is where scrolling starts, and only those the server has
 * a thumbnail for. Photos only on the phone are drawn from the phone's file.
 *
 * Kept free of React Native imports so it can be unit-tested.
 */
export function planWarming(assets: readonly Asset[], limit = WARM_LIMIT): Asset[] {
  const seen = new Set<string>();
  const wanted: Asset[] = [];
  for (const asset of assets) {
    if (asset.id.startsWith(LOCAL_ID_PREFIX) || asset.thumbStatus !== 'ready' || seen.has(asset.id)) continue;
    seen.add(asset.id);
    wanted.push(asset);
  }
  // Stable: photos taken at the same moment keep the list's order.
  wanted.sort((a, b) => (a.takenAt < b.takenAt ? 1 : a.takenAt > b.takenAt ? -1 : 0));
  return wanted.slice(0, Math.max(0, limit));
}
