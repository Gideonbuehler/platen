/**
 * Turning a folder on the phone into an album in Platen: which of its photos
 * still have to be sent to the server, and which are ready to go in the album.
 *
 * Kept free of React Native imports so it can be unit-tested.
 */

export interface FolderSyncPlan {
  /** Photos in the folder that have not been put in the album yet, newest first as given. */
  fresh: string[];
  /** Of those, the ones Platen does not have a copy of yet. */
  toUpload: string[];
  /** Of those, the ones Platen has: ready to go in the album. */
  toAdd: { phoneId: string; serverId: string }[];
}

/**
 * `links` is phone id → Platen id for what has been sent. `synced` is what an
 * earlier run already put in the album, so a photo taken out of the album
 * stays out instead of coming back on every run.
 */
export function planFolderSync(
  phoneIds: readonly string[],
  links: Readonly<Record<string, string>>,
  synced: ReadonlySet<string>,
): FolderSyncPlan {
  const fresh = phoneIds.filter((id) => !synced.has(id));
  const toUpload: string[] = [];
  const toAdd: { phoneId: string; serverId: string }[] = [];
  for (const phoneId of fresh) {
    const serverId = links[phoneId];
    if (serverId) toAdd.push({ phoneId, serverId });
    else toUpload.push(phoneId);
  }
  return { fresh, toUpload, toAdd };
}

export function chunk<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < list.length; at += size) out.push(list.slice(at, at + size));
  return out;
}
