import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { hideLocked } from '../lib/hideLocked';
import { isShared } from '../lib/invite';
import { showError } from '../lib/dialog';
import { useMediaAuth } from '../lib/mediaAuth';
import { mediaSource } from '../lib/mediaSource';
import { thumbhashSource } from '../lib/thumbhash';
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
  // A shared album chosen: something to say with the photos first.
  const [captionFor, setCaptionFor] = useState<Album | null>(null);
  const [caption, setCaption] = useState('');

  useEffect(() => {
    api
      .albums()
      // Only albums this account can add to: its own, and shared ones that let it.
      .then((list) => setAlbums(list.filter((album) => album.canEdit)))
      .catch(() => setAlbums([]));
  }, [user?.id]);

  return (
    <Sheet onClosed={onClose}>
      {(close) => {
        const add = async (album: Album, withCaption?: string) => {
          if (withCaption === undefined && isShared(album, user?.id)) {
            setCaptionFor(album);
            return;
          }
          setBusy(true);
          try {
            await api.addToAlbum(album.id, assetIds, withCaption);
            if (album.locked) await hideLocked(assetIds);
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

        if (captionFor) {
          return (
            <>
              <Text style={styles.title}>
                Add {assetIds.length === 1 ? 'a photo' : `${assetIds.length} photos`} to {captionFor.name}
              </Text>
              <View style={styles.captionBox}>
                <TextInput
                  value={caption}
                  onChangeText={setCaption}
                  placeholder="Say something with them… (optional)"
                  placeholderTextColor={palette.textTertiary}
                  style={[styles.input, styles.captionInput]}
                  multiline
                  maxLength={2000}
                  autoFocus
                />
                <PressableScale
                  onPress={() => void add(captionFor, caption.trim())}
                  disabled={busy}
                  style={[styles.createButton, styles.captionButton, busy && styles.disabled]}
                >
                  {busy ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.createText}>{caption.trim() ? 'Add with caption' : 'Add'}</Text>
                  )}
                </PressableScale>
              </View>
            </>
          );
        }

        return (
          <>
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
                <PressableScale
                  onPress={create}
                  disabled={busy || !name.trim()}
                  style={[styles.createButton, (busy || !name.trim()) && styles.disabled]}
                >
                  <Text style={styles.createText}>Create</Text>
                </PressableScale>
              </View>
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
                renderItem={({ item }) => (
                  <View>
                    <PressableScale scaleTo={0.98} style={styles.row} onPress={() => void add(item)}>
                      <View style={styles.cover}>
                        {item.coverAssetId && auth ? (
                          <Image
                            source={mediaSource(auth, `/assets/${item.coverAssetId}/thumbnail`)}
                            placeholder={thumbhashSource(item.coverThumbhash)}
                            placeholderContentFit="cover"
                            style={styles.coverImage}
                            contentFit="cover"
                            transition={150}
                            cachePolicy="memory-disk"
                          />
                        ) : (
                          <Ionicons name={item.locked ? 'lock-closed-outline' : 'albums-outline'} size={20} color={palette.textSecondary} />
                        )}
                      </View>
                      <View style={styles.rowText}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {item.name}
                        </Text>
                        <Text style={styles.rowDetail}>
                          {item.assetCount} {item.assetCount === 1 ? 'item' : 'items'}
                          {isShared(item, user?.id)
                            ? item.ownerId === user?.id
                              ? ' · shared'
                              : ` · ${item.ownerName}’s`
                            : ''}
                        </Text>
                      </View>
                    </PressableScale>
                  </View>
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
      fontSize: fontSize.md,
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
    rowText: { flex: 1 },
    cover: {
      width: 44,
      height: 44,
      borderRadius: radius.lg,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceRaised,
    },
    coverImage: { width: '100%', height: '100%' },
    newCover: { backgroundColor: p.accentMuted },
    rowTitle: { fontSize: fontSize.md, color: p.textPrimary, fontWeight: '500' },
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
      height: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
      color: p.textPrimary,
      fontSize: fontSize.md,
    },
    createButton: {
      height: 44,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.lg,
      backgroundColor: p.accent,
      justifyContent: 'center',
    },
    disabled: { opacity: 0.4 },
    captionBox: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, gap: spacing.md },
    captionInput: { height: undefined, minHeight: 80, maxHeight: 160, paddingTop: spacing.md, textAlignVertical: 'top' },
    captionButton: { alignItems: 'center', height: 46 },
    createText: { color: '#fff', fontWeight: '600', fontSize: fontSize.md },
  });
