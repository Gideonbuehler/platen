import { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text } from 'react-native';
import Reanimated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { confirmAndDelete } from '../lib/deleteMedia';
import { showAlert, showError, showToast } from '../lib/dialog';
import { isLocalOnly } from '../lib/gallery';
import { announceChange } from '../lib/galleryChanges';
import { useMediaAuth } from '../lib/mediaAuth';
import { duration } from '../lib/motion';
import { ensureInPlaten } from '../lib/platenCopies';
import { useSession } from '../lib/session';
import { moveToSecureFolder } from '../lib/secureFolder';
import { syncLedgerFromServer } from '../lib/backup';
import { shareAssets } from '../lib/shareMedia';
import { fontSize, spacing } from '../lib/theme';
import type { Asset } from '../types';
import { AlbumPicker } from './AlbumPicker';
import { Glass } from './Glass';
import { PressableScale } from './PressableScale';
import { markSaved, saveToPhone } from '../lib/sharedSave';

type Busy = 'secure' | 'share' | 'favourite' | 'album' | 'unalbum' | 'save' | null;

const items = (count: number) => (count === 1 ? '1 item' : `${count} items`);

/** Says so when photos only on the phone have to be backed up before the rest can happen. */
const backingUp = (count: number) => showToast(`Backing up ${items(count)} first…`, { icon: 'cloud-upload-outline' });

/**
 * What can be done with the photos selected in a grid. Sits where the tab bar
 * was, which fades away while selecting.
 *
 * Favourites and albums live in Platen; photos only on the phone are backed
 * up first, there and then, rather than turned away.
 */
export function SelectionBar({
  selected,
  bottom,
  album,
  secure,
  onClose,
}: {
  selected: Asset[];
  bottom: number;
  /** In an album the person can change: offers taking photos out of it. */
  album?: { id: string; name: string; onRemoved: (ids: string[]) => void };
  /** In the secure folder, or among what was deleted from it. */
  secure?: { trashed: boolean };
  onClose: () => void;
}) {
  const { palette, user } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const auth = useMediaAuth();
  const [busy, setBusy] = useState<Busy>(null);
  const [albumIds, setAlbumIds] = useState<string[] | null>(null);

  const allFavourite = selected.length > 0 && selected.every((asset) => asset.isFavorite);
  // In a shared album, others' photos can be looked at and saved, not changed.
  const allMine = selected.every((asset) => isLocalOnly(asset) || asset.ownerId === user?.id);
  const notOnPhone = selected.filter((asset) => !asset.local && !isLocalOnly(asset));

  const saveToThisPhone = async () => {
    setBusy('save');
    try {
      const { saved, failed } = await saveToPhone(notOnPhone, album?.name ?? 'Platen');
      if (album) await markSaved(album.id, saved);
      showToast(failed > 0 ? `Saved ${saved.length}; ${failed} could not be` : `Saved ${saved.length} to this phone`, {
        icon: 'download-outline',
        tone: failed > 0 ? undefined : 'success',
      });
      onClose();
    } catch (err) {
      showError('Could not save them', err);
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    setBusy('share');
    try {
      await shareAssets(selected, auth);
    } catch (err) {
      showError('Could not share', err);
    } finally {
      setBusy(null);
    }
  };

  const favourite = async () => {
    const value = !allFavourite;
    setBusy('favourite');
    try {
      const { ids, replacements } = await ensureInPlaten(selected, backingUp);
      for (let start = 0; start < ids.length; start += 6) {
        await Promise.all(ids.slice(start, start + 6).map((id) => api.updateAsset(id, { isFavorite: value })));
      }
      announceChange({ replace: replacements, favourite: { ids, value } });
      showToast(value ? 'Added to favourites' : 'Removed from favourites', { icon: value ? 'heart' : 'heart-outline' });
    } catch (err) {
      showError('Could not update favourites', err);
    } finally {
      setBusy(null);
    }
  };

  const addToAlbum = async () => {
    setBusy('album');
    try {
      const { ids, replacements } = await ensureInPlaten(selected, backingUp);
      announceChange({ replace: replacements });
      setAlbumIds(ids);
    } catch (err) {
      showError('Could not back them up', err);
    } finally {
      setBusy(null);
    }
  };

  const removeFromAlbum = () => {
    if (!album) return;
    // Only Platen's photos can be in an album; nothing here is phone-only.
    const ids = selected.filter((asset) => !isLocalOnly(asset)).map((asset) => asset.id);
    showAlert(
      `Remove ${items(ids.length)} from ${album.name}?`,
      'They stay in your library.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          onPress: async () => {
            setBusy('unalbum');
            try {
              await api.removeFromAlbum(album.id, ids);
              album.onRemoved(ids);
              onClose();
              showToast(`Removed from ${album.name}`, { tone: 'success' });
            } catch (err) {
              showError('Could not remove them', err);
            } finally {
              setBusy(null);
            }
          },
        },
      ],
      { icon: 'remove-circle-outline' },
    );
  };

  const inSecure = async (action: (ids: string[]) => Promise<unknown>, done: string, back = true) => {
    setBusy('secure');
    const ids = selected.map((asset) => asset.id);
    try {
      await action(ids);
      // Out in the open again, so are the phone's own copies.
      await syncLedgerFromServer();
      announceChange(back ? { returned: ids, locks: true } : { removed: ids });
      onClose();
      showToast(done, { tone: 'success' });
    } catch (err) {
      showError('Could not do that', err);
    } finally {
      setBusy(null);
    }
  };
  const deleteForever = () =>
    showAlert(
      `Delete ${items(selected.length)} for good?`,
      'This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete forever', style: 'destructive', onPress: () => void inSecure(api.deleteForever, 'Deleted for good', false) },
      ],
      { icon: 'trash-outline', tone: 'danger' },
    );

  const remove = () =>
    void confirmAndDelete(selected, (outcome) => {
      announceChange({ removed: outcome.removed, leftPhone: outcome.leftPhone });
      onClose();
    });

  const canSecure = allMine && !secure;
  // Seven buttons on a narrow phone leave room for the number alone.
  const crowded = canSecure && notOnPhone.length > 0;
  const bin = { styles, palette, busy: busy === 'secure' };

  return (
    <>
      <Reanimated.View
        entering={FadeIn.duration(duration.base)}
        exiting={FadeOut.duration(duration.quick)}
        style={[styles.bar, { bottom }]}
      >
        <Glass radius={BAR_HEIGHT / 2} deep />
        <PressableScale onPress={onClose} hitSlop={10} style={styles.button} accessibilityLabel="Clear selection">
          <Ionicons name="close" size={20} color={palette.textPrimary} />
        </PressableScale>
        <Text style={styles.count} numberOfLines={1} accessibilityLabel={`${selected.length} selected`}>
          {crowded ? selected.length : `${selected.length} selected`}
        </Text>

        {secure?.trashed ? (
          <>
            <BarButton
              {...bin}
              icon="arrow-undo-outline"
              label="Restore"
              onPress={() => void inSecure(api.restoreAssets, 'Restored')}
            />
            <BarButton {...bin} icon="trash-outline" label="Delete forever" onPress={deleteForever} />
          </>
        ) : (
          <>

        <BarButton icon="share-outline" label="Share" busy={busy === 'share'} onPress={share} styles={styles} palette={palette} />
        {allMine && !secure && (
          <BarButton
            icon={allFavourite ? 'heart' : 'heart-outline'}
            label={allFavourite ? 'Remove from favourites' : 'Favourite'}
            busy={busy === 'favourite'}
            onPress={favourite}
            styles={styles}
            palette={palette}
            tint={allFavourite ? palette.accent : undefined}
          />
        )}
        {notOnPhone.length > 0 && (
          <BarButton
            icon="download-outline"
            label="Save to this phone"
            busy={busy === 'save'}
            onPress={saveToThisPhone}
            styles={styles}
            palette={palette}
          />
        )}
        {album ? (
          <BarButton
            icon="remove-circle-outline"
            label={`Remove from ${album.name}`}
            busy={busy === 'unalbum'}
            onPress={removeFromAlbum}
            styles={styles}
            palette={palette}
          />
        ) : secure ? (
          <BarButton
            {...bin}
            icon="lock-open-outline"
            label="Move out of the secure folder"
            onPress={() => void inSecure(api.removeFromSecure, 'Moved out: back in Photos')}
          />
        ) : allMine ? (
          <BarButton
            icon="albums-outline"
            label="Add to album"
            busy={busy === 'album'}
            onPress={addToAlbum}
            styles={styles}
            palette={palette}
          />
        ) : null}
        {canSecure && (
          <BarButton
            icon="lock-closed-outline"
            label="Move to secure folder"
            onPress={() =>
              moveToSecureFolder(selected, () => {
                album?.onRemoved(selected.map((asset) => asset.id));
                onClose();
              })
            }
            styles={styles}
            palette={palette}
          />
        )}
        {allMine && <BarButton icon="trash-outline" label="Delete" onPress={remove} styles={styles} palette={palette} />}
          </>
        )}
      </Reanimated.View>

      {albumIds && (
        <AlbumPicker
          assetIds={albumIds}
          onClose={() => setAlbumIds(null)}
          onAdded={(name) => {
            setAlbumIds(null);
            onClose();
            showToast(`Added to ${name}`, { tone: 'success' });
          }}
        />
      )}
    </>
  );
}

function BarButton({
  icon,
  label,
  busy,
  onPress,
  styles,
  palette,
  tint,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  busy?: boolean;
  onPress: () => void;
  styles: ReturnType<typeof makeStyles>;
  palette: ReturnType<typeof useSession>['palette'];
  tint?: string;
}) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={busy}
      hitSlop={6}
      style={styles.button}
      accessibilityLabel={label}
      accessibilityRole="button"
    >
      {busy ? (
        <ActivityIndicator size="small" color={palette.accent} />
      ) : (
        <Ionicons name={icon} size={20} color={tint ?? palette.textPrimary} />
      )}
    </PressableScale>
  );
}

const BAR_HEIGHT = 58;

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    bar: {
      position: 'absolute',
      left: spacing.md,
      right: spacing.md,
      height: BAR_HEIGHT,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.md,
      borderRadius: BAR_HEIGHT / 2,
      overflow: 'hidden',
    },
    count: { flex: 1, fontSize: fontSize.sm + 1, fontWeight: '600', color: p.textPrimary, marginLeft: spacing.xs },
    button: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  });
