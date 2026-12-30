/**
 * Changes made to photos in one place (the viewer, a selection), passed to
 * every grid that is showing them, so a deleted photo does not linger in the
 * timeline until it next reloads.
 */
import type { Asset } from '../types';

export interface GalleryChange {
  /** Gone from every list. */
  removed?: string[];
  /** Back in the lists after all: restored, or out of the secure folder. */
  returned?: string[];
  /** Still in Platen, no longer on this phone. */
  leftPhone?: string[];
  favourite?: { ids: string[]; value: boolean };
  /** Phone-only photos that now have a copy in Platen: old id → the photo now. */
  replace?: Record<string, Asset>;
  /** Something was locked, unlocked for good, or moved in or out of the secure folder. */
  locks?: true;
}

const listeners = new Set<(change: GalleryChange) => void>();

export function announceChange(change: GalleryChange): void {
  listeners.forEach((listener) => listener(change));
}

export function onGalleryChange(listener: (change: GalleryChange) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
