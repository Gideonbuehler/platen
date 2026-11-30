import { fetchDeviceAssets } from './backup';
import { freeableOnPhone } from './deletePlan';
import { readLocalLibrary } from './localLibrary';
import { deleteFromPhone } from './nativeMedia';
import { offerToSkipTrashPrompt } from './trashPrompt';

/**
 * "Free up space": remove from the phone what Platen already has.
 *
 * Asks the server what it holds from this phone rather than trusting the
 * phone's own record, so a photo deleted from Platen since is never removed
 * from the phone too.
 */
export interface Freeable {
  ids: string[];
  bytes: number;
  sizes: Map<string, number>;
}

/** Null when the server cannot be reached. */
export async function findFreeable(): Promise<Freeable | null> {
  const onServer = await fetchDeviceAssets();
  if (!onServer) return null;
  const onPhone = await readLocalLibrary(() => {}, { cancelled: false });
  return freeableOnPhone(
    onPhone.map((item) => item.id),
    onServer.assets ?? onServer.deviceAssetIds.map((deviceAssetId) => ({ deviceAssetId })),
  );
}

/** Removes them, and says how much went. Android asks first; nothing goes if the answer is no. */
export async function freeUp(found: Freeable): Promise<{ count: number; bytes: number }> {
  await offerToSkipTrashPrompt();
  const gone = await deleteFromPhone(found.ids);
  return { count: gone.length, bytes: gone.reduce((sum, id) => sum + (found.sizes.get(id) ?? 0), 0) };
}
