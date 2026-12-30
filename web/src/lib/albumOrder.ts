import type { Album } from '@platen/shared';

/** How the Albums page can be ordered. The phone app has the same in mobile/src/lib/albumOrder.ts. */
export const ALBUM_SORTS = [
  { key: 'updated', label: 'Recently updated' },
  { key: 'newest', label: 'Newest first' },
  { key: 'oldest', label: 'Oldest first' },
  { key: 'az', label: 'Name, A to Z' },
  { key: 'za', label: 'Name, Z to A' },
  { key: 'photos', label: 'Most photos' },
] as const;
export type AlbumSort = (typeof ALBUM_SORTS)[number]['key'];

/** Each album is one of these: private when locked, whoever is in it. */
export type AlbumKind = 'shared' | 'regular' | 'private';
export const ALBUM_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'shared', label: 'Shared' },
  { key: 'regular', label: 'Regular' },
  { key: 'private', label: 'Private' },
] as const satisfies readonly { key: AlbumKind | 'all'; label: string }[];

/** The kinds to show after a tap on one. None chosen, or every one, is all of them: []. */
export function toggleKind(kinds: readonly AlbumKind[], key: AlbumKind | 'all'): AlbumKind[] {
  if (key === 'all') return [];
  const next = kinds.includes(key) ? kinds.filter((kind) => kind !== key) : [...kinds, key];
  return next.length === 3 ? [] : next;
}

type Sortable = Pick<Album, 'name' | 'ownerId' | 'sharedWith' | 'assetCount' | 'createdAt' | 'updatedAt'> & {
  locked?: boolean;
};

const byName = (a: Sortable, b: Sortable) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
const ORDER: Record<AlbumSort, (a: Sortable, b: Sortable) => number> = {
  updated: (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  newest: (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  oldest: (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
  az: byName,
  za: (a, b) => byName(b, a),
  photos: (a, b) => b.assetCount - a.assetCount,
};

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Every word somewhere in the name, whatever the case or accents. */
export const nameMatches = (name: string, search: string): boolean =>
  plain(search).trim().split(/\s+/).every((word) => plain(name).includes(word));

const kindOf = (album: Sortable, self: string | undefined): AlbumKind =>
  album.locked ? 'private' : album.ownerId !== self || album.sharedWith.length > 0 ? 'shared' : 'regular';

/** The albums to show, in order, with the locked ones apart. */
export function organiseAlbums<T extends Sortable>(
  albums: readonly T[],
  { search, sort, kinds, self }: { search: string; sort: AlbumSort; kinds: readonly AlbumKind[]; self: string | undefined },
): { open: T[]; locked: T[] } {
  const shown = albums
    .filter((album) => (kinds.length === 0 || kinds.includes(kindOf(album, self))) && nameMatches(album.name, search))
    .sort((a, b) => ORDER[sort](a, b) || byName(a, b));
  return { open: shown.filter((album) => !album.locked), locked: shown.filter((album) => album.locked) };
}
