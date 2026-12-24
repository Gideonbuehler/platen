import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import Reanimated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { FaceAvatar } from '../../src/components/FaceAvatar';
import { PhotoGrid } from '../../src/components/PhotoGrid';
import { Glass } from '../../src/components/Glass';
import { PressableScale } from '../../src/components/PressableScale';
import { ScreenTitle, SectionTitle } from '../../src/components/ScreenTitle';
import { TabPage } from '../../src/components/TabPage';
import { Scrim } from '../../src/components/Scrim';
import { useDockScroll } from '../../src/lib/dock';
import { retryMediaAuth, useMediaAuth } from '../../src/lib/mediaAuth';
import { mediaSource } from '../../src/lib/mediaSource';
import { api, ApiError } from '../../src/lib/api';
import { ignoredNotice, searchIdeas, stillTyped } from '../../src/lib/searchWords';
import { useSession } from '../../src/lib/session';
import { fontSize, radius, spacing } from '../../src/lib/theme';
import type { Asset, CombinedSearch, PeopleGroup, Person, SearchFilter, SearchStatus } from '../../src/types';
import { useTabBarSpace } from '../../src/components/GlassTabBar';

const NOTHING: CombinedSearch = {
  filters: [],
  text: '',
  textIgnored: false,
  assets: [],
  order: 'relevance',
  hasMore: false,
};

const FILTER_ICONS: Record<SearchFilter['kind'], keyof typeof Ionicons.glyphMap> = {
  person: 'person',
  group: 'people',
  place: 'location-outline',
  date: 'calendar-outline',
  video: 'videocam-outline',
};

/** Things to look through, for a server that can search by what photos show. */
const BROWSE = [
  { label: 'Night', query: 'night' },
  { label: 'Sea', query: 'sea' },
  { label: 'Mountains', query: 'mountains' },
  { label: 'Portraits', query: 'portrait of a person' },
] as const;

/**
 * A photo for each of those, found once while the app is open: every one is a
 * search, on a server that may be a Raspberry Pi. One after another, too.
 */
let browseCovers: Promise<(Asset | null)[]> | null = null;
function findBrowseCovers(): Promise<(Asset | null)[]> {
  browseCovers ??= (async () => {
    const covers: (Asset | null)[] = [];
    for (const { query } of BROWSE) {
      const hits = await api.search(query);
      const taken = new Set(covers.map((asset) => asset?.id));
      covers.push(hits.find(({ asset }) => asset.type === 'image' && !taken.has(asset.id))?.asset ?? null);
    }
    return covers;
  })();
  // Not reached: tried again the next time.
  browseCovers.catch(() => {
    browseCovers = null;
  });
  return browseCovers;
}

async function findPhotos(query: string, literal: string[], semantic: boolean): Promise<CombinedSearch> {
  try {
    return await api.searchCombined(query, literal);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) throw err;
  }
  // A server from before combined search: by content, or by details when it
  // has ML switched off, so the tab is never simply dead.
  const assets = semantic
    ? (await api.search(query)).map((hit) => hit.asset)
    : await api.searchMetadata(query);
  return { ...NOTHING, text: query, assets, order: semantic ? 'relevance' : 'date' };
}

export default function SearchScreen() {
  const tabBarSpace = useTabBarSpace();
  const insets = useSafeAreaInsets();
  const auth = useMediaAuth();
  const onScroll = useDockScroll();
  const { palette } = useSession();
  const styles = makeStyles(palette);

  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<CombinedSearch>(NOTHING);
  /** Words the person said are not a person or a date after all. */
  const [literal, setLiteral] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<SearchStatus | null>(null);
  const router = useRouter();

  // People and groups are found by name, on the phone: there are few enough of them.
  const [everyone, setEveryone] = useState<Person[]>([]);
  const [groups, setGroups] = useState<PeopleGroup[]>([]);
  useFocusEffect(
    useCallback(() => {
      void api.people().then(setEveryone).catch(() => {});
      void api.groups().then(setGroups).catch(() => {});
    }, []),
  );
  const typed = input.trim().toLowerCase();
  const peopleFound = useMemo(
    () => (typed ? everyone.filter((person) => person.name?.toLowerCase().includes(typed)) : []),
    [everyone, typed],
  );
  const groupsFound = useMemo(
    () =>
      typed
        ? groups.filter(
            (group) =>
              group.name.toLowerCase().includes(typed) ||
              group.people.some((person) => person.name?.toLowerCase().includes(typed)),
          )
        : [],
    [groups, typed],
  );

  useEffect(() => {
    void api.searchStatus().then(setStatus).catch(() => {});
  }, []);

  // Debounce: each keystroke would otherwise queue a CLIP text encode on a
  // server that may be a Raspberry Pi.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(input.trim());
      setLiteral((words) => stillTyped(words, input));
    }, 400);
    return () => clearTimeout(timer);
  }, [input]);

  useEffect(() => {
    if (query.length === 0) {
      // A search still running when the field was cleared is cancelled below
      // and never clears the spinner itself.
      setSearching(false);
      setFound(NOTHING);
      setError(null);
      return;
    }

    let cancelled = false;
    setSearching(true);

    void (async () => {
      try {
        setError(null);
        const next = await findPhotos(query, literal, status?.enabled ?? false);
        if (!cancelled) setFound(next);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Search failed.');
      } finally {
        if (!cancelled) setSearching(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [query, literal, status?.enabled]);

  const semantic = status?.enabled ?? false;
  const ideas = useMemo(() => searchIdeas(everyone, semantic), [everyone, semantic]);
  const [covers, setCovers] = useState<(Asset | null)[]>([]);
  useEffect(() => {
    if (!semantic) return;
    let cancelled = false;
    findBrowseCovers().then(
      (next) => {
        if (!cancelled) setCovers(next);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [semantic]);
  const browse = BROWSE.flatMap((item, index) => (covers[index] ? [{ ...item, cover: covers[index]! }] : []));
  const results = found.assets;
  const countText = found.hasMore
    ? `First ${results.length.toLocaleString()} photos`
    : `${results.length.toLocaleString()} ${results.length === 1 ? 'photo' : 'photos'}`;

  return (
    <TabPage index={1}>
      {/* Out of the way of the photos once there is something to look for. */}
      {input.length === 0 ? <ScreenTitle title="Search" /> : <View style={{ height: insets.top + spacing.lg }} />}
      <View style={styles.field}>
        <Glass radius={FIELD_HEIGHT / 2} />
        <Ionicons name="search" size={20} color={palette.textSecondary} />
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder={semantic ? 'People, places, dates, what’s in it' : 'People, places, dates, filenames'}
          placeholderTextColor={palette.textSecondary}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
        />
        {searching && <ActivityIndicator size="small" color={palette.accent} />}
        {input.length > 0 && !searching && (
          <Pressable onPress={() => setInput('')} hitSlop={8}>
            <Ionicons name="close-circle" size={18} color={palette.textTertiary} />
          </Pressable>
        )}
      </View>

      {status && semantic && status.pending > 0 && (
        <Text style={styles.notice}>
          Indexing {status.indexed.toLocaleString()} of {status.total.toLocaleString()} photos —
          results improve as it finishes.
        </Text>
      )}

      {query.length > 0 && found.filters.length > 0 && (
        <View style={styles.filters}>
          {found.filters.map((filter) => (
            <Pressable
              key={`${filter.kind} ${filter.source}`}
              style={styles.filter}
              onPress={() => setLiteral((words) => [...words, filter.source])}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel={`${filter.label}. Search for the words “${filter.source}” instead`}
            >
              {filter.coverFaceId ? (
                <FaceAvatar faceId={filter.coverFaceId} size={22} />
              ) : (
                <Ionicons name={FILTER_ICONS[filter.kind]} size={14} color={palette.accent} style={styles.filterIcon} />
              )}
              <Text style={styles.filterText} numberOfLines={1}>
                {filter.label}
              </Text>
              <Ionicons name="close" size={14} color={palette.textTertiary} />
            </Pressable>
          ))}
        </View>
      )}

      {query.length > 0 && found.textIgnored && results.length > 0 && (
        <Text style={styles.notice}>{ignoredNotice(found.text)}</Text>
      )}

      {error && <Text style={styles.error}>{error}</Text>}

      {query.length === 0 ? (
        <Reanimated.ScrollView
          onScroll={onScroll}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.suggestions, { paddingBottom: tabBarSpace }]}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.chips}
          >
            {ideas.slice(0, IDEAS_SHOWN).map((suggestion) => (
              <PressableScale key={suggestion} style={styles.chip} onPress={() => setInput(suggestion)}>
                <Text style={styles.chipText}>{suggestion}</Text>
              </PressableScale>
            ))}
          </ScrollView>

          {browse.length > 0 && auth && (
            <View style={styles.browse}>
              <SectionTitle>Browse</SectionTitle>
              <View style={styles.browseGrid}>
                {browse.map(({ label, query: search, cover }, index) => (
                  <Reanimated.View
                    key={label}
                    style={styles.browseCell}
                    entering={FadeInDown.duration(420).delay(index * 55)}
                  >
                    <PressableScale
                      style={styles.browseTile}
                      onPress={() => setInput(search)}
                      accessibilityRole="button"
                      accessibilityLabel={`Browse ${label}`}
                    >
                      <Image
                        source={mediaSource(auth, `/assets/${cover.id}/preview`, cover.updatedAt)}
                        placeholder={mediaSource(auth, `/assets/${cover.id}/thumbnail`, cover.updatedAt)}
                        placeholderContentFit="cover"
                        onError={retryMediaAuth}
                        style={StyleSheet.absoluteFill}
                        contentFit="cover"
                        transition={160}
                        cachePolicy="memory-disk"
                      />
                      <Scrim from="bottom" opacity={0.7} />
                      <Text style={styles.browseLabel}>{label}</Text>
                    </PressableScale>
                  </Reanimated.View>
                ))}
              </View>
            </View>
          )}

          {!semantic && (
            <Text style={styles.notice}>
              This server doesn’t search by what photos show, so use people, places, dates, filenames or
              cameras.
            </Text>
          )}
        </Reanimated.ScrollView>
      ) : (
        <PhotoGrid
          bottomSpace={tabBarSpace}
          assets={results}
          // Ranked by relevance, grouping them by date would scatter the best
          // matches down the page.
          groupByDate={found.order === 'date'}
          header={
            peopleFound.length > 0 || groupsFound.length > 0 || results.length > 0 ? (
              <View>
                {peopleFound.length > 0 && (
                  <View style={styles.matches}>
                    <Text style={styles.matchLabel}>People</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.matchRow}>
                      {peopleFound.map((person) => (
                        <PressableScale key={person.id} style={styles.match} onPress={() => router.push(`/person/${person.id}`)}>
                          <FaceAvatar faceId={person.coverFaceId} size={56} />
                          <Text style={styles.matchName} numberOfLines={1}>
                            {person.name}
                          </Text>
                        </PressableScale>
                      ))}
                    </ScrollView>
                  </View>
                )}
                {groupsFound.length > 0 && (
                  <View style={styles.matches}>
                    <Text style={styles.matchLabel}>Groups</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.matchRow}>
                      {groupsFound.map((group) => (
                        <PressableScale key={group.id} style={styles.groupChip} onPress={() => router.push(`/group/${group.id}`)}>
                          <Ionicons name="people" size={16} color={palette.accent} />
                          <Text style={styles.groupChipText} numberOfLines={1}>
                            {group.name}
                          </Text>
                        </PressableScale>
                      ))}
                    </ScrollView>
                  </View>
                )}
                {results.length > 0 && (
                  <Text style={styles.count}>{countText}</Text>
                )}
              </View>
            ) : null
          }
          empty={
            searching || peopleFound.length > 0 || groupsFound.length > 0 ? null : (
              <View style={styles.empty}>
                <Ionicons name="search-outline" size={36} color={palette.textTertiary} />
                <Text style={styles.emptyTitle}>No matches</Text>
                <Text style={styles.emptyBody}>
                  {found.filters.length > 0
                    ? 'No photos fit all of that. Tap one of the labels above to search for its words instead.'
                    : semantic
                      ? 'Try describing the scene differently — colours, objects, or the place.'
                      : 'Try part of a filename, or a camera model.'}
                </Text>
              </View>
            )
          }
        />
      )}
    </TabPage>
  );
}

const FIELD_HEIGHT = 50;
const IDEAS_SHOWN = 4;

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    field: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      marginHorizontal: spacing.lg,
      marginBottom: spacing.md,
      paddingHorizontal: 18,
      height: FIELD_HEIGHT,
      borderRadius: FIELD_HEIGHT / 2,
      overflow: 'hidden',
    },
    input: { flex: 1, height: '100%', color: p.textPrimary, fontSize: fontSize.md + 1 },
    count: {
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.sm,
      paddingBottom: spacing.md,
      fontSize: fontSize.sm + 1,
      color: p.textSecondary,
    },
    filters: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.sm,
    },
    filter: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      maxWidth: '100%',
      height: 36,
      paddingLeft: 7,
      paddingRight: 12,
      borderRadius: radius.full,
      backgroundColor: p.selected,
    },
    filterIcon: { marginLeft: 5 },
    filterText: { flexShrink: 1, fontSize: fontSize.sm, fontWeight: '600', color: p.textPrimary },
    notice: {
      marginHorizontal: spacing.lg,
      marginBottom: spacing.sm,
      fontSize: fontSize.xs,
      color: p.textTertiary,
      lineHeight: 17,
    },
    error: {
      margin: spacing.md,
      padding: spacing.md,
      borderRadius: radius.md,
      backgroundColor: p.dangerMuted,
      color: p.danger,
      fontSize: fontSize.sm,
    },
    suggestions: { paddingTop: spacing.sm, gap: spacing.md },
    chips: { gap: spacing.sm, paddingHorizontal: spacing.lg },
    chip: {
      height: 32,
      justifyContent: 'center',
      paddingHorizontal: 13,
      borderRadius: radius.full,
      backgroundColor: p.chip,
      borderWidth: 1,
      borderColor: p.borderSubtle,
    },
    chipText: { fontSize: fontSize.sm, color: p.textSecondary },
    browse: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.md },
    browseGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
    browseCell: { flexBasis: '45%', flexGrow: 1 },
    browseTile: { height: 142, borderRadius: 24, overflow: 'hidden', backgroundColor: p.surfaceRaised },
    browseLabel: { position: 'absolute', left: 16, bottom: 13, fontSize: 17, fontWeight: '600', color: '#fff' },
    matches: { paddingTop: spacing.sm, gap: spacing.sm },
    matchLabel: { paddingHorizontal: spacing.lg, fontSize: fontSize.sm, fontWeight: '600', color: p.textSecondary },
    matchRow: { gap: spacing.md, paddingHorizontal: spacing.lg },
    match: { alignItems: 'center', width: 64, gap: 4 },
    matchName: { fontSize: fontSize.xs, color: p.textPrimary },
    groupChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingHorizontal: spacing.md,
      height: 40,
      borderRadius: radius.full,
      backgroundColor: p.chip,
    },
    groupChipText: { fontSize: fontSize.sm, fontWeight: '600', color: p.textPrimary, maxWidth: 180 },
    empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.sm },
    emptyTitle: { fontSize: fontSize.lg, fontWeight: '600', color: p.textPrimary },
    emptyBody: {
      fontSize: fontSize.sm,
      color: p.textSecondary,
      textAlign: 'center',
      lineHeight: 20,
    },
  });
