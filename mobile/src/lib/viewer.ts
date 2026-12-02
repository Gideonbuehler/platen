import type { Asset } from '../types';

/**
 * The list the photo viewer is paging through.
 *
 * The viewer is addressed by a single asset id, which is what makes it
 * deep-linkable, but swiping needs to know what comes next. Passing the whole
 * list through route params would serialise hundreds of assets into a URL on
 * every tap, and refetching in the viewer would guess wrong — "next" means
 * something different in an album, a person, and a set of search results.
 *
 * So whichever grid opened the viewer hands over the list it is already
 * showing. Module state is enough: both live in the same JS context, and a
 * cold deep link simply finds nothing here and falls back to a single asset.
 */
let assets: Asset[] = [];

export function setViewerAssets(list: Asset[]): void {
  assets = list;
}

export function getViewerAssets(): Asset[] {
  return assets;
}

/**
 * The shared album the photos were opened from, if any: the viewer offers
 * reactions and comments, and saving others' photos to the phone.
 */
export interface ViewerAlbum {
  id: string;
  name: string;
  ownerId: string;
}
let album: ViewerAlbum | null = null;

export function setViewerAlbum(next: ViewerAlbum | null): void {
  album = next;
}

export function getViewerAlbum(): ViewerAlbum | null {
  return album;
}

/** The stacks among them: each photo in a stack, by id, to every photo of its stack. */
let stacks = new Map<string, string[]>();

export function setViewerStacks(next: Map<string, string[]>): void {
  stacks = next;
}

/** The photos of the stack this one is in, the cover first, or null when it is in none. */
export function stackOf(id: string): string[] | null {
  return stacks.get(id) ?? null;
}

/** Position of an asset in the current list, or -1 when it is not present. */
export function indexOfAsset(id: string): number {
  return assets.findIndex((asset) => asset.id === id);
}
