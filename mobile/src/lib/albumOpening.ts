import type { Album } from '../types';
import type { Rect } from './flightMath';

/**
 * An album being opened from its cover: where that is on screen, for the album
 * page to grow it into its own, and what is known of the album already, so
 * the page has its name before the server answers.
 */
interface AlbumOpening {
  album: Album;
  /** In window coordinates. */
  from: Rect;
  radius: number;
}

let opening: AlbumOpening | null = null;

export function setAlbumOpening(next: AlbumOpening): void {
  opening = next;
}

/** Once: opened again any other way, an album has nothing to grow from. */
export function takeAlbumOpening(id: string): AlbumOpening | null {
  const taken = opening?.album.id === id ? opening : null;
  opening = null;
  return taken;
}
