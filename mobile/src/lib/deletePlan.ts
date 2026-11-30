import type { Asset } from '../types';
import { isLocalOnly } from './gallery';

/**
 * What deleting means for photos that may live in two places: on this phone,
 * in Platen, or both.
 *
 * There is no "Platen only" choice for a photo that is in both. The phone's
 * copy would then show as backed up while Platen's sits in its trash, and
 * backup would not send it again, so it would end up with no backup at all.
 */

export interface DeleteTarget {
  /** The id in the list being shown. */
  assetId: string;
  /** Platen's copy, if it has one. */
  serverId: string | null;
  /** The phone's copy (a media library id), if it has one. */
  phoneId: string | null;
  /** Platen has it, so the phone's copy can go without losing it. */
  backedUp: boolean;
  type: Asset['type'];
}

export type DeleteChoice = 'phone' | 'everywhere';

export interface DeletePlan {
  title: string;
  message: string;
  /** In the order they are offered; the last is the strongest. */
  choices: { choice: DeleteChoice; label: string }[];
}

/**
 * Where each photo's copies are. A photo opened from Platen may also be on the
 * phone without the list saying so (in an album, say), which `links` knows.
 */
export function deleteTargets(
  assets: Asset[],
  links: Record<string, string>,
  backedUp: ReadonlySet<string>,
): DeleteTarget[] {
  const phoneFor = new Map<string, string>();
  for (const [phoneId, serverId] of Object.entries(links)) phoneFor.set(serverId, phoneId);

  return assets.map((asset) => {
    const localOnly = isLocalOnly(asset);
    const phoneId = asset.local?.id ?? (localOnly ? null : (phoneFor.get(asset.id) ?? null));
    const serverId = localOnly ? (phoneId ? (links[phoneId] ?? null) : null) : asset.id;
    const sent =
      serverId !== null || asset.local?.backedUp === true || (phoneId !== null && backedUp.has(phoneId));
    return { assetId: asset.id, serverId, phoneId, backedUp: sent, type: asset.type };
  });
}

function noun(targets: DeleteTarget[]): string {
  const videos = targets.filter((target) => target.type === 'video').length;
  const [one, many] =
    videos === targets.length ? ['video', 'videos'] : videos === 0 ? ['photo', 'photos'] : ['item', 'items'];
  return targets.length === 1 ? `this ${one}` : `${targets.length} ${many}`;
}

export function planDelete(targets: DeleteTarget[], phoneTrash: boolean): DeletePlan {
  const single = targets.length === 1;
  const it = single ? 'it' : 'them';
  const what = noun(targets);
  const onPhone = targets.filter((target) => target.phoneId !== null);
  const safe = onPhone.filter((target) => target.backedUp);
  const unsafe = onPhone.length - safe.length;

  if (onPhone.length === 0) {
    return {
      title: `Move ${what} to the trash?`,
      message: `Platen keeps ${it} in its trash for 30 days.`,
      choices: [{ choice: 'everywhere', label: 'Move to trash' }],
    };
  }

  if (safe.length === 0) {
    const notBackedUp = single
      ? 'It isn’t backed up.'
      : unsafe === targets.length
        ? 'They aren’t backed up.'
        : `${unsafe} of them aren’t backed up.`;
    const recovery = phoneTrash
      ? 'The phone keeps deleted photos in its trash for 30 days.'
      : 'Deleting from this phone can’t be undone.';
    return {
      title: `Delete ${what}?`,
      message: `${notBackedUp} ${recovery}`,
      choices: [{ choice: 'everywhere', label: 'Delete' }],
    };
  }

  const parts =
    safe.length === targets.length
      ? [
          `Remove from phone frees up space and keeps ${it} in Platen.`,
          `Delete everywhere also moves ${it} to Platen’s trash.`,
        ]
      : [
          `Remove from phone deletes only the ${safe.length} that Platen has a copy of.`,
          `Delete everywhere deletes all ${targets.length}, and Platen keeps its copies in its trash.`,
        ];
  if (phoneTrash) parts.push('The phone keeps what it deletes in its trash for 30 days.');
  else if (unsafe > 0) parts.push('Anything only on this phone can’t be recovered.');

  return {
    title: `Delete ${what}?`,
    message: parts.join(' '),
    choices: [
      { choice: 'phone', label: 'Remove from phone' },
      { choice: 'everywhere', label: 'Delete everywhere' },
    ],
  };
}

/**
 * "Free up space": the phone's photos that Platen has, by the server's own
 * word (not the phone's record of what it sent), and roughly what they take.
 */
export function freeableOnPhone(
  phoneIds: Iterable<string>,
  onServer: { deviceAssetId: string; fileSize?: number }[],
): { ids: string[]; bytes: number; sizes: Map<string, number> } {
  const sizes = new Map(onServer.map((entry) => [entry.deviceAssetId, entry.fileSize ?? 0]));
  const ids: string[] = [];
  let bytes = 0;
  for (const id of phoneIds) {
    const size = sizes.get(id);
    if (size === undefined) continue;
    ids.push(id);
    bytes += size;
  }
  return { ids, bytes, sizes };
}
