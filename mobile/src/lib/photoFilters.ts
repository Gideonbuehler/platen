import type { Asset } from '../types';

/**
 * The chips above the Photos grid. Each narrows what is already loaded, so
 * switching is instant and works offline too.
 */
export type PhotoFilter = 'all' | 'favourites' | 'videos' | 'screenshots' | 'notBackedUp';

export const PHOTO_FILTERS: { key: PhotoFilter; label: string; empty: string }[] = [
  { key: 'all', label: 'All', empty: 'No photos yet' },
  { key: 'favourites', label: 'Favourites', empty: 'No favourites yet. Tap the heart on a photo to add one.' },
  { key: 'videos', label: 'Videos', empty: 'No videos' },
  { key: 'screenshots', label: 'Screenshots', empty: 'No screenshots' },
  { key: 'notBackedUp', label: 'Not backed up', empty: 'Everything on this phone is backed up.' },
];

/** Phones name screenshots after themselves: "Screenshot_2024…", "Screen Shot 2019…". */
const SCREENSHOT = /screen[\s_-]?shot/i;

export function matchesFilter(asset: Asset, filter: PhotoFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'favourites':
      return asset.isFavorite;
    case 'videos':
      return asset.type === 'video';
    case 'screenshots':
      return asset.type === 'image' && SCREENSHOT.test(asset.originalFilename);
    case 'notBackedUp':
      return !!asset.local && !asset.local.backedUp;
  }
}

export function applyPhotoFilter(assets: Asset[], filter: PhotoFilter): Asset[] {
  return filter === 'all' ? assets : assets.filter((asset) => matchesFilter(asset, filter));
}
