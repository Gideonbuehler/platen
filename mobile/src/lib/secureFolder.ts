import type { Asset } from '../types';
import { api } from './api';
import { getGalleryLinks, noteLocked } from './backup';
import { deleteTargets } from './deletePlan';
import { showAlert, showError, showToast } from './dialog';
import { announceChange } from './galleryChanges';
import { deleteFromPhone, phoneHasTrash } from './nativeMedia';
import { ensureInPlaten } from './platenCopies';
import { offerToSkipTrashPrompt } from './trashPrompt';

/**
 * Asks, then moves photos into the secure folder, backing up first the ones
 * only on the phone. The phone's own gallery is outside Platen, so for photos
 * it still has it then offers to delete that copy.
 */
export function moveToSecureFolder(assets: Asset[], onMoved: () => void): void {
  const one = assets.length === 1;
  const move = async () => {
    try {
      const { ids } = await ensureInPlaten(assets, (count) =>
        showToast(`Backing up ${count === 1 ? '1 item' : `${count} items`} first…`, { icon: 'cloud-upload-outline' }),
      );
      await api.addToSecure(ids);
      await noteLocked(ids);
      announceChange({ removed: [...new Set([...ids, ...assets.map((asset) => asset.id)])], locks: true });
      onMoved();

      const { links, backedUp } = await getGalleryLinks();
      const phoneIds = deleteTargets(assets, links, backedUp).flatMap(({ phoneId }) => (phoneId ? [phoneId] : []));
      if (phoneIds.length === 0) {
        showToast('Moved to your secure folder', { tone: 'success', icon: 'lock-closed-outline' });
        return;
      }
      showAlert(
        'Moved. Delete from this phone too?',
        `Your phone’s own gallery app, and other apps, still show ${phoneIds.length === 1 ? 'its copy' : 'their copies'}. Platen keeps ${one ? 'the photo' : 'them'} in the secure folder either way.` +
          (phoneHasTrash() ? ' Deleted ones stay in the phone’s trash for a while: empty it to be sure.' : ''),
        [
          { text: 'Keep on phone', style: 'cancel' },
          {
            text: 'Delete from phone',
            style: 'destructive',
            onPress: async () => {
              try {
                await offerToSkipTrashPrompt();
                const gone = await deleteFromPhone(phoneIds);
                if (gone.length > 0) showToast('Deleted from this phone', { tone: 'success' });
              } catch (err) {
                showError('Could not delete from the phone', err);
              }
            },
          },
        ],
        { icon: 'lock-closed-outline' },
      );
    } catch (err) {
      showError('Could not move to the secure folder', err);
    }
  };
  showAlert(
    `Move ${one ? 'this' : `these ${assets.length}`} to your secure folder?`,
    `${one ? 'It leaves' : 'They leave'} every album and only show there, behind your account password.`,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Move', onPress: () => void move() },
    ],
    { icon: 'lock-closed-outline' },
  );
}
