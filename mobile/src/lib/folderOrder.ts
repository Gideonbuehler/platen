/**
 * The order the phone's folders are shown in: the ones people look for first
 * (Camera, Screenshots, Downloads), then albums they made themselves, then the
 * built-in ones an iPhone adds (Recents, Favorites, Selfies…), each biggest first.
 *
 * Kept free of React Native imports so it can be unit-tested.
 */
const FOLDER_ORDER = ['camera', 'screenshots', 'download', 'downloads'];

export interface Orderable {
  title: string;
  count: number;
  /** One of an iPhone's built-in albums, rather than one made by the person. */
  smart?: boolean;
}

export function orderFolders<T extends Orderable>(folders: readonly T[]): T[] {
  const rank = (folder: T) => {
    const at = FOLDER_ORDER.indexOf(folder.title.toLowerCase());
    return at < 0 ? FOLDER_ORDER.length : at;
  };
  return [...folders].sort(
    (a, b) => rank(a) - rank(b) || Number(!!a.smart) - Number(!!b.smart) || b.count - a.count,
  );
}
