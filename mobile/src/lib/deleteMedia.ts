
import type { Asset } from '../types';
import { api } from './api';
import { getGalleryLinks } from './backup';
import { deleteTargets, planDelete, type DeleteChoice, type DeleteTarget } from './deletePlan';
import { deleteFromPhone, phoneHasTrash } from './nativeMedia';
import { showAlert, showError, showToast } from './dialog';
import { offerToSkipTrashPrompt } from './trashPrompt';

/** What a delete changed, for the screen to update its lists. */
export interface DeleteOutcome {
  /** No longer in the list at all. */
  removed: string[];
  /** Still in Platen, but no longer on this phone. */
  leftPhone: string[];
}

const SERVER_BATCH = 1000;

async function deleteInPlaten(ids: string[]): Promise<void> {
  for (let start = 0; start < ids.length; start += SERVER_BATCH) {
    await api.deleteAssets(ids.slice(start, start + SERVER_BATCH));
  }
}

/** Resolves null if the person said no when Android asked. */
async function runDelete(choice: DeleteChoice, targets: DeleteTarget[]): Promise<DeleteOutcome | null> {
  if (choice === 'phone') {
    const safe = targets.filter((target) => target.phoneId !== null && target.backedUp);
    if (safe.length > 0) await offerToSkipTrashPrompt();
    const gone = new Set(await deleteFromPhone(safe.map((target) => target.phoneId!)));
    if (gone.size === 0) return null;
    const outcome: DeleteOutcome = { removed: [], leftPhone: [] };
    for (const target of safe) {
      if (!gone.has(target.phoneId!)) continue;
      // A phone-only entry was the phone's copy; Platen's shows once the list reloads.
      if (target.serverId === target.assetId) outcome.leftPhone.push(target.assetId);
      else outcome.removed.push(target.assetId);
    }
    return outcome;
  }

  // The phone first: Android may ask, and a "no" there should stop it all.
  const phoneIds = targets.flatMap((target) => (target.phoneId ? [target.phoneId] : []));
  if (phoneIds.length > 0) await offerToSkipTrashPrompt();
  const gone = new Set(await deleteFromPhone(phoneIds));
  if (phoneIds.length > 0 && gone.size === 0) return null;

  const going = targets.filter((target) => !target.phoneId || gone.has(target.phoneId));
  await deleteInPlaten(going.flatMap((target) => (target.serverId ? [target.serverId] : [])));
  return { removed: going.map((target) => target.assetId), leftPhone: [] };
}

/**
 * Deletes these from Platen (to its trash) and from this phone (to its trash
 * where it has one), without asking: for a screen that has already asked.
 * Resolves null if Android's own confirmation was declined.
 */
export async function deleteEverywhere(assets: Asset[]): Promise<DeleteOutcome | null> {
  const { links, backedUp } = await getGalleryLinks();
  return runDelete('everywhere', deleteTargets(assets, links, backedUp));
}

/**
 * Asks how to delete these, does it, and reports what changed. Says nothing
 * more if the person cancels.
 */
export async function confirmAndDelete(assets: Asset[], onDone: (outcome: DeleteOutcome) => void): Promise<void> {
  if (assets.length === 0) return;
  const { links, backedUp } = await getGalleryLinks();
  const targets = deleteTargets(assets, links, backedUp);
  const plan = planDelete(targets, phoneHasTrash());

  const run = async (choice: DeleteChoice) => {
    try {
      const outcome = await runDelete(choice, targets);
      if (!outcome) return;
      onDone(outcome);
      const count = outcome.removed.length + outcome.leftPhone.length;
      const items = count === 1 ? 'item' : `${count} items`;
      showToast(
        choice === 'phone'
          ? `Removed ${count === 1 ? 'it' : items} from this phone`
          : count === 1
            ? 'Deleted'
            : `Deleted ${items}`,
        { tone: 'success' },
      );
    } catch (err) {
      showError('Could not delete', err);
    }
  };

  showAlert(
    plan.title,
    plan.message,
    [
      { text: 'Cancel', style: 'cancel' },
      ...plan.choices.map(({ choice, label }) => ({
        text: label,
        style: 'destructive' as const,
        onPress: () => void run(choice),
      })),
    ],
    { cancelable: true, icon: 'trash-outline', tone: 'danger' },
  );
}
