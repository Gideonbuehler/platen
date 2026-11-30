import { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text } from 'react-native';
import Reanimated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { getGalleryLinks } from '../lib/backup';
import { confirmAndDelete } from '../lib/deleteMedia';
import { deleteTargets } from '../lib/deletePlan';
import { showAlert, showError, showToast } from '../lib/dialog';
import { isLocalOnly } from '../lib/gallery';
import { announceChange } from '../lib/galleryChanges';
import { useMediaAuth } from '../lib/mediaAuth';
import { useSession } from '../lib/session';
import { shareAssets } from '../lib/shareMedia';
import { fontSize, radius, spacing } from '../lib/theme';
import type { Asset } from '../types';
import { AlbumPicker } from './AlbumPicker';
import { PressableScale } from './PressableScale';
import { duration } from '../lib/motion';

type Busy = 'share' | 'favourite' | null;

/** Platen's copies of these photos, including phone photos whose server copy is known. */
async function platenIds(assets: Asset[]): Promise<{ ids: string[]; missing: number }> {
  const { links, backedUp } = await getGalleryLinks();
  const targets = deleteTargets(assets, links, backedUp);
  const ids = targets.flatMap((target) => (target.serverId ? [target.serverId] : []));
  return { ids, missing: targets.length - ids.length };
}

/**
 * What can be done with the photos selected in a grid. Floats above the tab
 * bar, where the photo viewer's actions would be.
 */
export function SelectionBar({
  selected,
  bottom,
  onClose,
}: {
  selected: Asset[];
  bottom: number;
  onClose: () => void;
}) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const auth = useMediaAuth();
  const [busy, setBusy] = useState<Busy>(null);
  const [albumIds, setAlbumIds] = useState<string[] | null>(null);

  const onlyOnPhone = selected.every(isLocalOnly);
  const allFavourite = selected.length > 0 && selected.every((asset) => isLocalOnly(asset) || asset.isFavorite);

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
      const { ids } = await platenIds(selected);
      for (let start = 0; start < ids.length; start += 6) {
        await Promise.all(ids.slice(start, start + 6).map((id) => api.updateAsset(id, { isFavorite: value })));
      }
      announceChange({ favourite: { ids, value } });
      showToast(value ? 'Added to favourites' : 'Removed from favourites', { icon: value ? 'heart' : 'heart-outline' });
    } catch (err) {
      showError('Could not update favourites', err);
    } finally {
      setBusy(null);
    }
  };

  const addToAlbum = async () => {
    const { ids, missing } = await platenIds(selected);
    if (ids.length === 0) {
      showAlert('Not backed up yet', 'Albums are in Platen, so these can go in one once they are backed up.', undefined, {
        icon: 'cloud-offline-outline',
      });
      return;
    }
    if (missing > 0) {
      showAlert(
        `${missing} not backed up yet`,
        `Albums are in Platen, so ${missing === 1 ? 'that one is' : 'those are'} left out.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Continue', onPress: () => setAlbumIds(ids) },
        ],
        { icon: 'cloud-offline-outline' },
      );
      return;
    }
    setAlbumIds(ids);
  };

  const remove = () =>
    void confirmAndDelete(selected, (outcome) => {
      announceChange({ removed: outcome.removed, leftPhone: outcome.leftPhone });
      onClose();
    });

  return (
    <>
      <Reanimated.View
        entering={FadeIn.duration(duration.base)}
        exiting={FadeOut.duration(duration.quick)}
        style={[styles.bar, { bottom }]}
      >
        <PressableScale onPress={onClose} hitSlop={10} style={styles.button} accessibilityLabel="Clear selection">
          <Ionicons name="close" size={20} color={palette.textPrimary} />
        </PressableScale>
        <Text style={styles.count} numberOfLines={1}>
          {selected.length} selected
        </Text>

        <BarButton icon="share-outline" label="Share" busy={busy === 'share'} onPress={share} styles={styles} palette={palette} />
        {!onlyOnPhone && (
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
        <BarButton icon="albums-outline" label="Add to album" onPress={addToAlbum} styles={styles} palette={palette} />
        <BarButton icon="trash-outline" label="Delete" onPress={remove} styles={styles} palette={palette} />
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

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    bar: {
      position: 'absolute',
      left: spacing.md,
      right: spacing.md,
      height: 50,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.sm,
      borderRadius: radius.full,
      backgroundColor: p.surfaceOverlay,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.borderSubtle,
      elevation: 6,
      shadowColor: '#000',
      shadowOpacity: 0.18,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
    },
    count: { flex: 1, fontSize: fontSize.sm + 1, fontWeight: '600', color: p.textPrimary, marginLeft: spacing.xs },
    button: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  });
