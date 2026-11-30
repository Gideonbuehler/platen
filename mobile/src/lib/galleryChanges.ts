/**
 * Changes made to photos in one place (the viewer, a selection), passed to
 * every grid that is showing them, so a deleted photo does not linger in the
 * timeline until it next reloads.
 */
export interface GalleryChange {
  /** Gone from every list. */
  removed?: string[];
  /** Still in Platen, no longer on this phone. */
  leftPhone?: string[];
  favourite?: { ids: string[]; value: boolean };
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
