import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import Reanimated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { api } from '../lib/api';
import { showError } from '../lib/dialog';
import { useMediaAuth } from '../lib/mediaAuth';
import { mediaSource } from '../lib/mediaSource';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import type { Album } from '../types';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';

/** A sheet for putting the selected photos in an album, or a new one. */
export function AlbumPicker({
  assetIds,
  onClose,
  onAdded,
}: {
  /** Platen photos to add. */
  assetIds: string[];
  /** Called once the sheet has gone, however it was closed. */
  onClose: () => void;
  onAdded: (albumName: string) => void;
}) {
  const { palette, user } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const auth = useMediaAuth();
  const [albums, setAlbums] = useState<Album[] | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .albums()
      // Only albums this account can add to.
      .then((list) => setAlbums(list.filter((album) => album.ownerId === user?.id)))
      .catch(() => setAlbums([]));
  }, [user?.id]);

  return (
    <Sheet onClosed={onClose}>
      {(close) => {
        const add = async (album: Album) => {
          setBusy(true);
          try {
            await api.addToAlbum(album.id, assetIds);
            close(() => onAdded(album.name));
          } catch (err) {
            showError('Could not add them', err);
            setBusy(false);
          }
        };

        const create = async () => {
          const trimmed = name.trim();
          if (!trimmed) return;
          setBusy(true);
          try {
            await api.createAlbum(trimmed, assetIds);
            close(() => onAdded(trimmed));
          } catch (err) {
            showError('Could not create the album', err);
            setBusy(false);
          }
        };

        return (
          <>
            <Text style={styles.title}>Add to album</Text>

            {naming ? (
              <Reanimated.View entering={FadeInDown.duration(180)} style={styles.newRow}>
                <TextInput
                  value={name}
                  onChangeText={setName}
                  placeholder="Album name"
                  placeholderTextColor={palette.textTertiary}
                  style={styles.input}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={create}
                />
                <PressableScale
                  onPress={create}
                  disabled={busy || !name.trim()}
                  style={[styles.createButton, (busy || !name.trim()) && styles.disabled]}
                >
                  <Text style={styles.createText}>Create</Text>
                </PressableScale>
              </Reanimated.View>
            ) : (
              <PressableScale scaleTo={0.98} style={styles.row} onPress={() => setNaming(true)}>
                <View style={[styles.cover, styles.newCover]}>
                  <Ionicons name="add" size={24} color={palette.accent} />
                </View>
                <Text style={styles.rowTitle}>New album</Text>
              </PressableScale>
            )}

            {albums === null || busy ? (
              <ActivityIndicator color={palette.accent} style={{ margin: spacing.xl }} />
            ) : (
              <FlatList
                data={albums}
                keyExtractor={(album) => album.id}
                style={styles.list}
                keyboardShouldPersistTaps="handled"
                renderItem={({ item, index }) => (
                  <Reanimated.View entering={FadeIn.delay(Math.min(index, 8) * 30).duration(200)}>
                    <PressableScale scaleTo={0.98} style={styles.row} onPress={() => void add(item)}>
                      <View style={styles.cover}>
                        {item.coverAssetId && auth ? (
                          <Image
                            source={mediaSource(auth, `/assets/${item.coverAssetId}/thumbnail`)}
                            style={styles.coverImage}
                            contentFit="cover"
                            transition={150}
                            cachePolicy="memory-disk"
                          />
                        ) : (
                          <Ionicons name="albums-outline" size={20} color={palette.textSecondary} />
                        )}
                      </View>
                      <View style={styles.rowText}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {item.name}
                        </Text>
                        <Text style={styles.rowDetail}>
                          {item.assetCount} {item.assetCount === 1 ? 'item' : 'items'}
                        </Text>
                      </View>
                    </PressableScale>
                  </Reanimated.View>
                )}
              />
            )}
          </>
        );
      }}
    </Sheet>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    title: {
      fontSize: fontSize.lg,
      fontWeight: '700',
      color: p.textPrimary,
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.sm,
    },
    list: { flexGrow: 0 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
    },
    rowText: { flex: 1 },
    cover: {
      width: 52,
      height: 52,
      borderRadius: radius.lg,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceRaised,
    },
    coverImage: { width: '100%', height: '100%' },
    newCover: { backgroundColor: p.accentMuted },
    rowTitle: { fontSize: fontSize.md, color: p.textPrimary, fontWeight: '600' },
    rowDetail: { fontSize: fontSize.sm, color: p.textSecondary, marginTop: 2 },
    newRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
    },
    input: {
      flex: 1,
      height: 48,
      paddingHorizontal: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
      color: p.textPrimary,
      fontSize: fontSize.md,
    },
    createButton: {
      height: 48,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.lg,
      backgroundColor: p.accent,
      justifyContent: 'center',
    },
    disabled: { opacity: 0.4 },
    createText: { color: '#fff', fontWeight: '600', fontSize: fontSize.md },
  });
