import type { Asset } from '../types';
import { backupNow, getGalleryLinks } from './backup';
import { deleteTargets } from './deletePlan';
import { isLocalOnly } from './gallery';

/**
 * Favourites and albums live in Platen, so a photo needs its copy there first.
 * `ensureInPlaten` finds Platen's copy of each photo, and backs up the ones
 * that are only on the phone, there and then.
 */
export interface InPlaten {
  /** Platen's ids, in the order the photos were given. */
  ids: string[];
  /**
   * Phone-only entries that now have a copy in Platen, keyed by their old id:
   * a list showing them can swap them for these.
   */
  replacements: Record<string, Asset>;
}

export async function ensureInPlaten(
  assets: Asset[],
  /** Told how many have to be backed up first, when any do. */
  onBackingUp?: (count: number) => void,
): Promise<InPlaten> {
  const { links, backedUp } = await getGalleryLinks();
  const targets = deleteTargets(assets, links, backedUp);
  const missing = targets.flatMap((target) => (!target.serverId && target.phoneId ? [target.phoneId] : []));
  if (missing.length > 0) onBackingUp?.(missing.length);
  const uploaded = missing.length > 0 ? await backupNow(missing) : {};

  const ids: string[] = [];
  const replacements: Record<string, Asset> = {};
  targets.forEach((target, index) => {
    const serverId = target.serverId ?? (target.phoneId ? uploaded[target.phoneId] : undefined);
    if (!serverId) return;
    ids.push(serverId);
    const asset = assets[index]!;
    if (isLocalOnly(asset)) {
      replacements[asset.id] = {
        ...asset,
        id: serverId,
        local: asset.local ? { ...asset.local, backedUp: true } : undefined,
      };
    }
  });
  return { ids, replacements };
}
