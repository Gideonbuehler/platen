import type { Asset } from '../types';

/**
 * Which photos of a shared album to save to the phone by themselves: those
 * others added (yours are on your phone already, or in your library) that
 * have not been saved before. Newest last, so the gallery fills in order.
 *
 * Kept free of React Native imports so it can be unit-tested.
 */
export function toSave(assets: readonly Asset[], self: string, saved: readonly string[]): Asset[] {
  const done = new Set(saved);
  return assets
    .filter((asset) => asset.ownerId !== self && !done.has(asset.id) && !asset.deletedAt)
    .sort((a, b) => (a.takenAt < b.takenAt ? -1 : a.takenAt > b.takenAt ? 1 : 0));
}

/** The phone album shared photos go into: the shared album's name, made safe for a folder. */
export function phoneFolderName(albumName: string): string {
  const cleaned = albumName.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || 'Platen shared';
}
