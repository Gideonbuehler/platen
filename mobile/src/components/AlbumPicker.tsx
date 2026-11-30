import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import type { Album } from '../types';

/** A sheet for putting the selected photos in an album, or a new one. */
export function AlbumPicker({
  assetIds,
  onClose,
  onAdded,
}: {
  /** Platen photos to add. */
  assetIds: string[];
  onClose: () => void;
  onAdded: (albumName: string) => void;
}) {
  const { palette, user } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const insets = useSafeAreaInsets();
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

  const add = async (album: Album) => {
    setBusy(true);
    try {
      await api.addToAlbum(album.id, assetIds);
      onAdded(album.name);
    } catch (err) {
      Alert.alert('Could not add them', err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await api.createAlbum(trimmed, assetIds);
      onAdded(trimmed);
    } catch (err) {
      Alert.alert('Could not create the album', err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
        <Text style={styles.title}>Add to album</Text>

        {naming ? (
          <View style={styles.newRow}>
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
            <Pressable onPress={create} disabled={busy || !name.trim()} style={styles.createButton}>
              <Text style={styles.createText}>Create</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable style={styles.row} onPress={() => setNaming(true)}>
            <View style={[styles.cover, styles.newCover]}>
              <Ionicons name="add" size={22} color={palette.accent} />
            </View>
            <Text style={styles.rowTitle}>New album</Text>
          </Pressable>
        )}

        {albums === null || busy ? (
          <ActivityIndicator color={palette.accent} style={{ margin: spacing.xl }} />
        ) : (
          <FlatList
            data={albums}
            keyExtractor={(album) => album.id}
            style={styles.list}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <Pressable style={styles.row} onPress={() => add(item)}>
                <View style={styles.cover}>
                  <Ionicons name="albums-outline" size={20} color={palette.textSecondary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.rowDetail}>
                    {item.assetCount} {item.assetCount === 1 ? 'item' : 'items'}
                  </Text>
                </View>
              </Pressable>
            )}
          />
        )}
      </View>
    </Modal>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
    sheet: {
      maxHeight: '70%',
      backgroundColor: p.surfaceOverlay,
      borderTopLeftRadius: radius.xl,
      borderTopRightRadius: radius.xl,
      paddingTop: spacing.lg,
    },
    title: {
      fontSize: fontSize.lg,
      fontWeight: '600',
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
    cover: {
      width: 44,
      height: 44,
      borderRadius: radius.md,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceRaised,
    },
    newCover: { backgroundColor: p.accentMuted },
    rowTitle: { fontSize: fontSize.md, color: p.textPrimary, fontWeight: '500' },
    rowDetail: { fontSize: fontSize.sm, color: p.textSecondary },
    newRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
    },
    input: {
      flex: 1,
      height: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      backgroundColor: p.surfaceRaised,
      color: p.textPrimary,
      fontSize: fontSize.md,
    },
    createButton: {
      height: 44,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.md,
      backgroundColor: p.accent,
      justifyContent: 'center',
    },
    createText: { color: '#fff', fontWeight: '600', fontSize: fontSize.md },
  });
