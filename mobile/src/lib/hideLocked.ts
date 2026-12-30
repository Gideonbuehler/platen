import { noteLocked } from './backup';
import { announceChange } from './galleryChanges';

/**
 * Photos that have just gone into a locked album leave Photos at once, the
 * phone's own copies of them too. Not worth failing for: the next refresh
 * does the same.
 */
export async function hideLocked(assetIds: string[]): Promise<void> {
  await noteLocked(assetIds).catch(() => {});
  announceChange({ locks: true });
}
