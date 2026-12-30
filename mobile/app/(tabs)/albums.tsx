import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Dimensions,
  Linking,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import Reanimated, { FadeInRight } from 'react-native-reanimated';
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
import { GlassBox } from '../../src/components/GlassControls';
import { TabPage } from '../../src/components/TabPage';
import { PrintStackTile } from '../../src/components/PrintStackTile';
import { ScreenTitle, SectionTitle } from '../../src/components/ScreenTitle';
import { newsLine } from '../../src/lib/albumNews';
import { setAlbumOpening } from '../../src/lib/albumOpening';
import { useDockScroll } from '../../src/lib/dock';
import { AvatarStack } from '../../src/components/Avatar';
import { isShared } from '../../src/lib/invite';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ALBUM_SORTS,
  nameMatches,
  organiseAlbums,
  type AlbumKind,
  type AlbumSort,
} from '../../src/lib/albumOrder';
import { AlbumFilterSheet } from '../../src/components/AlbumFilterSheet';
import { MenuSheet } from '../../src/components/MenuSheet';

const COLUMNS = 2;
const COVER_RADIUS = 24;
const CARD_WIDTH = 310;
const CARD_RADIUS = 28;
const NEWS_FOR = 8;
const SORT_KEY = 'platen.albums.sort';

/**
 * Albums: the ones shared with other people as big cards, each with the last
 * thing that happened in it; your own as covers; and the phone's folders
 * (Camera, Screenshots, WhatsApp…). A cover opens into its album.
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

  const size = (Dimensions.get('window').width - spacing.lg * 2 - spacing.md) / COLUMNS;
  const onScroll = useDockScroll();

  const [search, setSearch] = useState('');
  // Which to show; none chosen is all of them.
  const [kinds, setKinds] = useState<AlbumKind[]>([]);
  const [filtering, setFiltering] = useState(false);
  const [lockedOpen, setLockedOpen] = useState(false);
  const [sort, setSort] = useState<AlbumSort>('updated');
  const [sorting, setSorting] = useState(false);
  useEffect(() => {
    AsyncStorage.getItem(SORT_KEY).then(
      (saved) => setSort(ALBUM_SORTS.find(({ key }) => key === saved)?.key ?? 'updated'),
      () => {},
    );
  }, []);
  const [shared, own, locked] = useMemo(() => {
    const organised = organiseAlbums(albums, { search, sort, kinds, self: user?.id });
    return [
      organised.open.filter((album) => isShared(album, user?.id)),
      organised.open.filter((album) => !isShared(album, user?.id)),
      organised.locked,
    ];
  }, [albums, user?.id, search, sort, kinds]);
  const shownFolders = kinds.length > 0 && !kinds.includes('regular') ? [] : folders.filter((folder) => nameMatches(folder.title, search));
  // For the news below, which does not go by what is searched for.
  const together = useMemo(() => albums.filter((album) => isShared(album, user?.id)), [albums, user?.id]);

  // The latest news of each shared album, a request each: only the first few,
  // which are the ones on screen, and again only when the list is reloaded.
  const [news, setNews] = useState<Record<string, string>>({});
  useEffect(() => {
    let cancelled = false;
    for (const album of together.filter((one) => !one.locked).slice(0, NEWS_FOR)) {
      api.albumActivity(album.id).then(
        ({ items }) => {
          if (cancelled || !items[0]) return;
          const line = newsLine(items[0], user?.id);
          setNews((current) => (current[album.id] === line ? current : { ...current, [album.id]: line }));
        },
        () => {},
      );
    }
    return () => {
      cancelled = true;
    };
  }, [together, user?.id]);

  // The cover grows into the album's own, from wherever it is on screen.
  const covers = useRef(new Map<string, View | null>());
  const open = (album: Album, radius: number) => {
    const cover = covers.current.get(album.id);
    const go = () => router.push({ pathname: '/album/[id]', params: { id: album.id, grow: '1' } });
    if (!cover || !album.coverAssetId) {
      router.push(`/album/${album.id}`);
      return;
    }
    cover.measureInWindow((x, y, width, height) => {
      if (width > 0) setAlbumOpening({ album, from: { x, y, width, height }, radius });
      go();
    });
  };
  const coverImage = (album: Album, quality: 'thumbnail' | 'preview') =>
    album.coverAssetId && auth ? (
      <Image
        source={mediaSource(auth, `/assets/${album.coverAssetId}/${quality}`, album.updatedAt)}
        placeholder={thumbhashSource(album.coverThumbhash)}
        placeholderContentFit="cover"
        onError={retryMediaAuth}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        transition={160}
        cachePolicy="memory-disk"
      />
    ) : (
      <View style={styles.coverEmpty}>
        <Ionicons name={album.locked ? 'lock-closed-outline' : 'albums-outline'} size={24} color={palette.textTertiary} />
      </View>
    );
  const countOf = (album: Album) =>
    album.locked ? 'Locked' : `${album.assetCount} ${album.assetCount === 1 ? 'photo' : 'photos'}`;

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

  const grid = (list: Album[]) => (
    <View style={styles.grid}>
      {list.map((album, index) => (
        <PrintStackTile
          key={album.id}
          width={size}
          palette={palette}
          prints={0}
          enterDelay={enterDelay(album.id, index)}
          onPress={() => open(album, COVER_RADIUS)}
          accessibilityLabel={`${album.name}, ${countOf(album)}`}
          coverStyle={styles.cover}
          cover={
            <View
              ref={(node) => void covers.current.set(album.id, node)}
              collapsable={false}
              style={StyleSheet.absoluteFill}
            >
              {coverImage(album, 'thumbnail')}
            </View>
          }
        >
          <Text style={styles.name} numberOfLines={1}>
            {album.name}
          </Text>
          <Text style={styles.count} numberOfLines={1}>
            {album.mirror && (
              <>
                <Ionicons name="phone-portrait-outline" size={11} color={palette.textTertiary} />{' '}
              </>
            )}
            {countOf(album)}
          </Text>
        </PrintStackTile>
      ))}
    </View>
  );

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  return (
    <TabPage index={2}>
      <Reanimated.ScrollView
        style={styles.root}
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: tabBarSpace }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              loadFolders();
              await load();
              setRefreshing(false);
            }}
            tintColor={palette.accentText}
          />
        }
      >
        <ScreenTitle title="Albums" />
        {error && <Text style={styles.error}>{error}</Text>}

        <View style={styles.page}>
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

          {albums.length > 0 && (
            <View style={styles.tools}>
              <View style={styles.search}>
                <Ionicons name="search" size={17} color={palette.textTertiary} />
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Search albums"
                  accessibilityLabel="Search albums"
                  placeholderTextColor={palette.textTertiary}
                  style={styles.searchInput}
                  autoCorrect={false}
                  returnKeyType="search"
                  clearButtonMode="while-editing"
                />
                <PressableScale
                  hitSlop={8}
                  onPress={() => setFiltering(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Choose which albums to show"
                >
                  <Ionicons
                    name={kinds.length > 0 ? 'funnel' : 'funnel-outline'}
                    size={18}
                    color={kinds.length > 0 ? palette.accentText : palette.textSecondary}
                  />
                </PressableScale>
                <PressableScale
                  hitSlop={8}
                  onPress={() => setSorting(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Sort albums"
                >
                  <Ionicons name="swap-vertical" size={20} color={palette.textSecondary} />
                </PressableScale>
              </View>
              {shared.length + own.length + locked.length + shownFolders.length === 0 && (
                <Text style={styles.none}>No albums match.</Text>
              )}
            </View>
          )}

          {shared.length > 0 && (
            <View style={styles.section}>
              <SectionTitle>Shared</SectionTitle>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                snapToInterval={CARD_WIDTH + spacing.md}
                decelerationRate="fast"
                style={styles.bleed}
                contentContainerStyle={styles.folders}
              >
                {shared.map((album, index) => (
                  <Reanimated.View key={album.id} entering={FadeInRight.duration(420).delay(Math.min(index, 4) * 60)}>
                    <PressableScale
                      style={styles.card}
                      onPress={() => open(album, CARD_RADIUS)}
                      accessibilityRole="button"
                      accessibilityLabel={`${album.name}, shared, ${countOf(album)}`}
                    >
                      <View
                        ref={(node) => void covers.current.set(album.id, node)}
                        collapsable={false}
                        style={StyleSheet.absoluteFill}
                      >
                        {coverImage(album, 'preview')}
                      </View>
                      <GlassBox radius={20} overPhoto style={styles.caption}>
                        <View style={styles.captionText}>
                          <Text style={styles.captionName} numberOfLines={1}>
                            {album.name}
                          </Text>
                          <Text style={styles.captionNews} numberOfLines={1}>
                            {news[album.id] ?? countOf(album)}
                          </Text>
                        </View>
                        <AvatarStack
                          people={[{ id: album.ownerId, name: album.ownerName }, ...album.sharedWith]}
                          size={26}
                          max={3}
                        />
                      </GlassBox>
                    </PressableScale>
                  </Reanimated.View>
                ))}
              </ScrollView>
            </View>
          )}

          {own.length > 0 && (
            <View style={styles.section}>
              <SectionTitle>Yours</SectionTitle>
              {grid(own)}
            </View>
          )}

          {albums.length === 0 && !error && (
            <View style={styles.empty}>
              <Ionicons name="albums-outline" size={36} color={palette.textTertiary} />
              <Text style={styles.emptyTitle}>No albums yet</Text>
              <Text style={styles.emptyBody}>
                Albums you create on the web appear here. Grouping photos makes them far easier to
                find later, and to share.
              </Text>
            </View>
          )}

              {shownFolders.length > 0 && (
                <View style={styles.section}>
                  <SectionTitle>On this phone</SectionTitle>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.folders}
                    style={styles.bleed}
                  >
                    {shownFolders.map((folder) => (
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

          {/* Folded away at the very bottom until it is tapped. */}
          {locked.length > 0 && (
            <View style={styles.section}>
              <PressableScale
                scaleTo={0.98}
                style={styles.lockedRow}
                onPress={() => setLockedOpen((shown) => !shown)}
                accessibilityRole="button"
                accessibilityLabel={`Locked albums, ${locked.length}`}
                accessibilityState={{ expanded: lockedOpen }}
              >
                <Ionicons name="lock-closed-outline" size={17} color={palette.textSecondary} />
                <Text style={styles.lockedText}>Locked</Text>
                <Text style={styles.count}>{locked.length}</Text>
                <Ionicons name={lockedOpen ? 'chevron-down' : 'chevron-forward'} size={17} color={palette.textTertiary} />
              </PressableScale>
              {lockedOpen && grid(locked)}
            </View>
          )}
        </View>
      </Reanimated.ScrollView>
      {filtering && (
        <AlbumFilterSheet
          kinds={kinds}
          onChange={(next) => {
            setKinds(next);
            // Asked for by name, they are not kept folded away.
            setLockedOpen(next.includes('private'));
          }}
          onClose={() => setFiltering(false)}
        />
      )}
      {sorting && (
        <MenuSheet
          title="Sort albums"
          onClose={() => setSorting(false)}
          items={ALBUM_SORTS.map(({ key, label }) => ({
            icon: key === sort ? ('checkmark' as const) : SORT_ICONS[key],
            label,
            onPress: () => {
              setSort(key);
              void AsyncStorage.setItem(SORT_KEY, key).catch(() => {});
            },
          }))}
        />
      )}
    </TabPage>
  );
}

const SORT_ICONS = {
  updated: 'time-outline',
  newest: 'calendar-outline',
  oldest: 'calendar-outline',
  az: 'text-outline',
  za: 'text-outline',
  photos: 'images-outline',
} as const;

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    tools: { gap: spacing.md },
    search: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      height: 46,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.full,
      backgroundColor: p.chip,
    },
    searchInput: { flex: 1, height: 46, color: p.textPrimary, fontSize: fontSize.md },
    lockedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
    lockedText: { fontSize: fontSize.md, fontWeight: '600', color: p.textSecondary },
    none: { padding: spacing.lg, textAlign: 'center', fontSize: fontSize.sm, color: p.textSecondary },
    accessCard: {
      gap: spacing.sm,
      padding: spacing.lg,
      borderRadius: radius.xl,
      backgroundColor: p.chip,
    },
    accessTitle: { fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary },
    accessBody: { fontSize: fontSize.sm, color: p.textSecondary, lineHeight: 20 },
    accessButton: {
      alignSelf: 'flex-start',
      height: 38,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.full,
      justifyContent: 'center',
      backgroundColor: p.accentStrong,
    },
    accessButtonText: { color: '#fff', fontWeight: '600', fontSize: fontSize.sm },
    root: { flex: 1 },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    page: { paddingHorizontal: spacing.lg, gap: spacing.xl + spacing.xs },
    section: { gap: spacing.md },
    // Runs to the screen's edges while the rest of the page keeps its margin.
    bleed: { marginHorizontal: -spacing.lg },
    folders: { gap: spacing.md, paddingHorizontal: spacing.lg },
    folder: { width: 104 },
    folderCover: { width: 104, height: 104, borderRadius: radius.lg, backgroundColor: p.surfaceRaised },
    grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: spacing.lg },
    card: {
      width: CARD_WIDTH,
      height: 262,
      borderRadius: CARD_RADIUS,
      overflow: 'hidden',
      backgroundColor: p.surfaceRaised,
    },
    // On a photo whatever the theme, so white on dark glass.
    caption: {
      position: 'absolute',
      left: 10,
      right: 10,
      bottom: 10,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: 15,
      paddingVertical: 12,
    },
    captionText: { flex: 1, gap: 1 },
    captionName: { fontSize: 17, fontWeight: '600', letterSpacing: -0.2, color: '#fff' },
    captionNews: { fontSize: fontSize.sm, color: '#ddd8ec' },
    cover: {
      borderRadius: COVER_RADIUS,
      overflow: 'hidden',
      backgroundColor: p.surfaceRaised,
    },
    coverEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    name: {
      marginTop: spacing.sm,
      fontSize: fontSize.sm + 1,
      fontWeight: '600',
      color: p.textPrimary,
    },
    count: { fontSize: fontSize.sm, color: p.textSecondary },
    empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.sm },
    emptyTitle: { fontSize: fontSize.lg, fontWeight: '600', color: p.textPrimary },
    emptyBody: {
      fontSize: fontSize.sm,
      color: p.textSecondary,
      textAlign: 'center',
      lineHeight: 20,
    },
    error: {
      marginHorizontal: spacing.lg,
      marginBottom: spacing.md,
      padding: spacing.md,
      borderRadius: radius.lg,
      overflow: 'hidden',
      backgroundColor: p.dangerMuted,
      color: p.danger,
      fontSize: fontSize.sm,
    },
  });
