import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { MenuSheet } from '../../src/components/MenuSheet';
import { PhotoGrid } from '../../src/components/PhotoGrid';
import { PressableScale } from '../../src/components/PressableScale';
import { PromptSheet } from '../../src/components/PromptSheet';
import { api } from '../../src/lib/api';
import { showAlert, showError, showToast } from '../../src/lib/dialog';
import { useSession } from '../../src/lib/session';
import { shareAlbumLink } from '../../src/lib/shareLink';
import { fontSize, spacing } from '../../src/lib/theme';
import type { Album, Asset } from '../../src/types';

/**
 * One album. Its owner gets a ⋯ menu (rename, share a link, delete), and
 * selecting photos here offers taking them out of it.
 */
export default function AlbumScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { palette, user } = useSession();
  const router = useRouter();
  const styles = makeStyles(palette);

  const [album, setAlbum] = useState<Album | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'menu' | 'rename' | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [detail, page] = await Promise.all([api.album(id), api.albumAssets(id)]);
      setAlbum(detail);
      setAssets(page.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load this album.');
    }
  }, [id]);

  useEffect(() => {
    void load().finally(() => setLoading(false));
  }, [load]);

  const owned = album !== null && album.ownerId === user?.id;

  const onRemoved = useCallback((ids: string[]) => {
    const gone = new Set(ids);
    setAssets((list) => list.filter((asset) => !gone.has(asset.id)));
    setAlbum((current) => (current ? { ...current, assetCount: Math.max(0, current.assetCount - ids.length) } : current));
  }, []);
  const gridAlbum = useMemo(
    () => (album && owned ? { id: album.id, name: album.name, onRemoved } : undefined),
    [album, owned, onRemoved],
  );

  const share = async () => {
    if (!album) return;
    try {
      await shareAlbumLink(album.id, album.name);
    } catch (err) {
      showError('Could not share the album', err);
    }
  };

  const confirmDelete = () => {
    if (!album) return;
    showAlert(
      `Delete “${album.name}”?`,
      'The photos in it stay in your library. Anyone you shared it with loses access.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete album',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteAlbum(album.id);
              router.back();
              showToast('Album deleted', { tone: 'success' });
            } catch (err) {
              showError('Could not delete the album', err);
            }
          },
        },
      ],
      { icon: 'trash-outline', tone: 'danger' },
    );
  };

  return (
    <View style={styles.root}>
      <Stack.Screen
        options={{
          title: album?.name ?? 'Album',
          headerRight: owned
            ? () => (
                <PressableScale
                  onPress={() => setSheet('menu')}
                  hitSlop={12}
                  style={styles.headerButton}
                  accessibilityLabel="Album options"
                >
                  <Ionicons name="ellipsis-horizontal" size={22} color={palette.textPrimary} />
                </PressableScale>
              )
            : undefined,
        }}
      />
      {error && <Text style={styles.error}>{error}</Text>}

      <PhotoGrid
        assets={assets}
        loading={loading}
        onRefresh={load}
        album={gridAlbum}
        header={
          album ? (
            <Text style={styles.subtitle}>
              {album.assetCount} {album.assetCount === 1 ? 'item' : 'items'}
            </Text>
          ) : null
        }
        empty={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>This album is empty</Text>
            <Text style={styles.emptyBody}>
              Select photos anywhere in the app, then choose Add to album.
            </Text>
          </View>
        }
      />

      {sheet === 'menu' && album && (
        <MenuSheet
          title={album.name}
          onClose={() => setSheet((current) => (current === 'menu' ? null : current))}
          items={[
            { icon: 'create-outline', label: 'Rename', onPress: () => setSheet('rename') },
            { icon: 'link-outline', label: 'Share a link', onPress: () => void share() },
            { icon: 'trash-outline', label: 'Delete album', onPress: confirmDelete, destructive: true },
          ]}
        />
      )}

      {sheet === 'rename' && album && (
        <PromptSheet
          title="Rename album"
          initial={album.name}
          placeholder="Album name"
          confirmLabel="Save"
          errorTitle="Could not rename the album"
          onSubmit={async (name) => {
            const renamed = await api.renameAlbum(album.id, name);
            setAlbum((current) => (current ? { ...current, name: renamed.name } : renamed));
            showToast('Renamed', { tone: 'success' });
          }}
          onClose={() => setSheet(null)}
        />
      )}
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    headerButton: { padding: spacing.xs },
    subtitle: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      fontSize: fontSize.sm,
      color: p.textTertiary,
    },
    empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.sm },
    emptyTitle: { fontSize: fontSize.lg, fontWeight: '600', color: p.textPrimary },
    emptyBody: { fontSize: fontSize.sm, color: p.textSecondary, textAlign: 'center' },
    error: {
      margin: spacing.md,
      padding: spacing.md,
      borderRadius: 10,
      backgroundColor: p.dangerMuted,
      color: p.danger,
      fontSize: fontSize.sm,
    },
  });
