import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Dimensions,
  FlatList,
  Linking,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { api } from '../../src/lib/api';
import { foldersNeedFullAccess, readPhoneFolders, type PhoneFolder } from '../../src/lib/localLibrary';
import { mirroredFolderIds, syncPhoneAlbums } from '../../src/lib/albumMirror';
import { retryMediaAuth, useMediaAuth } from '../../src/lib/mediaAuth';
import { mediaSource } from '../../src/lib/mediaSource';
import { thumbhashSource } from '../../src/lib/thumbhash';
import { useSession } from '../../src/lib/session';
import { fontSize, radius, spacing } from '../../src/lib/theme';
import type { Album } from '../../src/types';
import { useTabBarSpace } from '../../src/components/GlassTabBar';
import { PressableScale } from '../../src/components/PressableScale';
import { PrintStackTile } from '../../src/components/PrintStackTile';
import { AvatarStack } from '../../src/components/Avatar';
import { isShared } from '../../src/lib/invite';

const COLUMNS = 2;

/**
 * Albums: the phone's own folders (Camera, Screenshots, WhatsApp…) along the
 * top, as a gallery app shows them, then the albums in Platen.
 */
export default function AlbumsScreen() {
  const tabBarSpace = useTabBarSpace();
  const { palette, user } = useSession();
  const router = useRouter();
  const styles = makeStyles(palette);

  const [albums, setAlbums] = useState<Album[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [folders, setFolders] = useState<PhoneFolder[]>([]);
  // iPhone, "Selected photos" access: it cannot list the albums at all.
  const [needsAccess, setNeedsAccess] = useState(false);
  const auth = useMediaAuth();

  // From the phone, not the server: read on every visit, so new photos and
  // folders show, and never waited on.
  const loadFolders = useCallback(() => {
    void foldersNeedFullAccess().then(setNeedsAccess);
    // A folder mirrored as a Platen album shows there, not here.
    void Promise.all([readPhoneFolders(), mirroredFolderIds()])
      .then(([all, mirrored]) => setFolders(all.filter((folder) => !mirrored.has(folder.id))))
      .catch(() => {});
  }, []);
  useFocusEffect(loadFolders);
  // Back from Settings, after changing what Platen may see.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') loadFolders();
    });
    return () => subscription.remove();
  }, [loadFolders]);

  const load = useCallback(async () => {
    try {
      setError(null);
      setAlbums(await api.albums());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load albums.');
    }
  }, []);

  // The phone's albums, as Platen albums: a new one made on the phone shows
  // here without waiting for the next backup.
  useFocusEffect(
    useCallback(() => {
      void syncPhoneAlbums({ minIntervalMs: 60 * 1000 })
        .then((changed) => {
          if (changed === 0) return;
          void load();
          loadFolders();
        })
        .catch(() => {});
    }, [load, loadFolders]),
  );

  useEffect(() => {
    void load().finally(() => setLoading(false));
  }, [load]);

  // Back from an album that was renamed, deleted, or had photos added: reload quietly.
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false;
        return;
      }
      void load();
    }, [load]),
  );

  const size = (Dimensions.get('window').width - spacing.md * 3) / COLUMNS;

  // Tiles rise in one after another the first time the list shows them, and
  // never again: not when scrolled back into view, nor after a reload.
  const shown = useRef(new Set<string>());
  const firstShown = useRef<number | null>(null);
  const enterDelay = (id: string, index: number): number | null => {
    if (shown.current.has(id)) return null;
    shown.current.add(id);
    const now = Date.now();
    firstShown.current ??= now;
    // Only in the first moment: an album that turns up later just appears.
    if (now - firstShown.current > 600 || index > 11) return null;
    return index * 45;
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {error && <Text style={styles.error}>{error}</Text>}

      <FlatList
        data={albums}
        numColumns={COLUMNS}
        keyExtractor={(album) => album.id}
        contentContainerStyle={[styles.list, { paddingBottom: tabBarSpace }]}
        columnWrapperStyle={styles.row}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              loadFolders();
              await load();
              setRefreshing(false);
            }}
            tintColor={palette.accent}
          />
        }
        ListHeaderComponent={
          <>
            {needsAccess && (
              <View style={styles.accessCard}>
                <Text style={styles.accessTitle}>Allow all photos to share your albums</Text>
                <Text style={styles.accessBody}>
                  Your iPhone is only letting Platen see the photos you picked, so it cannot list your albums. Allow
                  access to all photos and they show here, ready to share.
                </Text>
                <PressableScale style={styles.accessButton} onPress={() => void Linking.openSettings()}>
                  <Text style={styles.accessButtonText}>Open Settings</Text>
                </PressableScale>
              </View>
            )}
            {folders.length > 0 && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>On this phone</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.folders}
                  style={styles.foldersScroller}
                >
                  {folders.map((folder) => (
                    <PressableScale
                      key={folder.id}
                      style={styles.folder}
                      onPress={() =>
                        router.push({ pathname: '/phone-album/[id]', params: { id: folder.id, title: folder.title } })
                      }
                    >
                      <Image
                        source={{ uri: folder.coverUri ?? undefined }}
                        style={styles.folderCover}
                        contentFit="cover"
                        transition={200}
                        cachePolicy="memory-disk"
                      />
                      <Text style={styles.name} numberOfLines={1}>
                        {folder.title}
                      </Text>
                      <Text style={styles.count}>{folder.count}</Text>
                    </PressableScale>
                  ))}
                </ScrollView>
              </View>
            )}
            {folders.length > 0 && albums.length > 0 && <Text style={styles.sectionTitle}>In Platen</Text>}
          </>
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="albums-outline" size={36} color={palette.textTertiary} />
            <Text style={styles.emptyTitle}>No albums yet</Text>
            <Text style={styles.emptyBody}>
              Albums you create on the web appear here. Grouping photos makes them far easier to
              find later, and to share.
            </Text>
          </View>
        }
        renderItem={({ item, index }) => (
          <PrintStackTile
            width={size}
            palette={palette}
            prints={Math.min(2, Math.max(0, item.assetCount - 1))}
            enterDelay={enterDelay(item.id, index)}
            onPress={() => router.push(`/album/${item.id}`)}
            accessibilityLabel={`${item.name}, ${item.assetCount} ${item.assetCount === 1 ? 'item' : 'items'}`}
            coverStyle={styles.cover}
            cover={
              <>
                {item.coverAssetId && auth ? (
                  <Image
                    source={mediaSource(auth, `/assets/${item.coverAssetId}/thumbnail`, item.updatedAt)}
                    placeholder={thumbhashSource(item.coverThumbhash)}
                    placeholderContentFit="cover"
                    onError={retryMediaAuth}
                    style={styles.coverImage}
                    contentFit="cover"
                    transition={160}
                    cachePolicy="memory-disk"
                  />
                ) : (
                  <View style={styles.coverEmpty}>
                    <Ionicons name="albums-outline" size={24} color={palette.textTertiary} />
                  </View>
                )}
                {isShared(item, user?.id) && (
                  <View style={styles.sharedBadge}>
                    <AvatarStack people={[{ id: item.ownerId, name: item.ownerName }, ...item.sharedWith]} size={20} max={3} />
                  </View>
                )}
              </>
            }
          >
            <Text style={styles.name} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={styles.count} numberOfLines={1}>
              {item.mirror && (
                <>
                  <Ionicons name="phone-portrait-outline" size={11} color={palette.textTertiary} />{' '}
                </>
              )}
              {item.assetCount} {item.assetCount === 1 ? 'item' : 'items'}
              {isShared(item, user?.id) ? (item.ownerId === user?.id ? ' · Shared' : ` · ${item.ownerName}’s`) : ''}
            </Text>
          </PrintStackTile>
        )}
      />
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    sharedBadge: { position: 'absolute', left: 6, bottom: 6 },
    accessCard: {
      gap: spacing.sm,
      padding: spacing.lg,
      marginBottom: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
    },
    accessTitle: { fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary },
    accessBody: { fontSize: fontSize.sm, color: p.textSecondary, lineHeight: 20 },
    accessButton: {
      alignSelf: 'flex-start',
      height: 38,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.full,
      justifyContent: 'center',
      backgroundColor: p.accent,
    },
    accessButtonText: { color: '#fff', fontWeight: '600', fontSize: fontSize.sm },
    root: { flex: 1, backgroundColor: p.surfaceBase },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceBase,
    },
    list: { padding: spacing.md, gap: spacing.lg },
    section: { marginBottom: spacing.sm },
    sectionTitle: { fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary, marginBottom: spacing.sm },
    // Runs to the screen's edges while the rest of the page keeps its margin.
    foldersScroller: { marginHorizontal: -spacing.md },
    folders: { gap: spacing.md, paddingHorizontal: spacing.md },
    folder: { width: 104 },
    folderCover: { width: 104, height: 104, borderRadius: radius.lg, backgroundColor: p.surfaceRaised },
    row: { gap: spacing.md },
    cover: {
      borderRadius: radius.lg,
      overflow: 'hidden',
      backgroundColor: p.surfaceRaised,
    },
    coverImage: { width: '100%', height: '100%' },
    coverEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    name: {
      marginTop: spacing.sm,
      fontSize: fontSize.sm,
      fontWeight: '500',
      color: p.textPrimary,
    },
    count: { fontSize: fontSize.xs, color: p.textTertiary },
    empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.sm },
    emptyTitle: { fontSize: fontSize.lg, fontWeight: '600', color: p.textPrimary },
    emptyBody: {
      fontSize: fontSize.sm,
      color: p.textSecondary,
      textAlign: 'center',
      lineHeight: 20,
    },
    error: {
      margin: spacing.md,
      padding: spacing.md,
      borderRadius: radius.md,
      backgroundColor: p.dangerMuted,
      color: p.danger,
      fontSize: fontSize.sm,
    },
  });
