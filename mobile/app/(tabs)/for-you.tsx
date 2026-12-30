import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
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
import { retryMediaAuth, useMediaAuth } from '../../src/lib/mediaAuth';
import { mediaSource } from '../../src/lib/mediaSource';
import { useSession } from '../../src/lib/session';
import { fontSize, radius, spacing } from '../../src/lib/theme';
import type { Asset, Memory, PeopleGroup, Person, PlacePoint } from '../../src/types';
import { useTabBarSpace } from '../../src/components/GlassTabBar';
import Reanimated from 'react-native-reanimated';
import { GlassBox } from '../../src/components/GlassControls';
import { MemoryCarousel } from '../../src/components/MemoryCarousel';
import { TabPage } from '../../src/components/TabPage';
import { PlacesMap } from '../../src/components/PlacesMap';
import { PressableScale } from '../../src/components/PressableScale';
import { ScreenTitle, SectionTitle } from '../../src/components/ScreenTitle';
import { useDockScroll } from '../../src/lib/dock';
import { Scrim } from '../../src/components/Scrim';

/**
 * For You: what your library has to show you, rather than a list of where
 * things are.
 *
 * This day in earlier years; the people in your photos and your groups of them; a map of where they were
 * taken; then your favourites and copies. Archive and Trash are small links at the end: places
 * you go to on purpose, not things to browse.
 *
 * Backup and Settings moved to the picture at the top of Photos: you set them
 * up once, and the backup badge there answers "am I backed up?" from the
 * screen you are on anyway.
 */
export default function ForYouScreen() {
  const tabBarSpace = useTabBarSpace();
  const { palette } = useSession();
  const router = useRouter();
  const styles = makeStyles(palette);

  const [people, setPeople] = useState<Person[]>([]);
  const [groups, setGroups] = useState<PeopleGroup[]>([]);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [places, setPlaces] = useState<PlacePoint[]>([]);
  const onScroll = useDockScroll();
  const [favourite, setFavourite] = useState<Asset | null>(null);
  const [suggestionCount, setSuggestionCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const auth = useMediaAuth();

  const load = useCallback(async () => {
    const [peopleResult, placesResult, suggestionsResult, groupsResult, favouritesResult, memoriesResult] = await Promise.allSettled([
      api.people(),
      api.places(),
      api.personSuggestions(),
      api.groups(),
      api.favorites(),
      api.memories(),
    ]);
    if (peopleResult.status === 'fulfilled') setPeople(peopleResult.value);
    if (groupsResult.status === 'fulfilled') setGroups(groupsResult.value);
    if (placesResult.status === 'fulfilled') {
      // The same places again keep the list they had: the map redraws for a new one.
      const next = placesResult.value;
      setPlaces((now) => (now.length === next.length && now.every((p, i) => p.id === next[i]!.id) ? now : next));
    }
    if (memoriesResult.status === 'fulfilled') setMemories(memoriesResult.value);
    if (favouritesResult.status === 'fulfilled') {
      const items = favouritesResult.value.items;
      setFavourite(items.find((asset) => asset.type === 'image') ?? items[0] ?? null);
    }
    setSuggestionCount(suggestionsResult.status === 'fulfilled' ? suggestionsResult.value.length : 0);
  }, []);

  // Refresh on focus: back from naming a person or making a group, it shows.
  useFocusEffect(
    useCallback(() => {
      void load().finally(() => setLoading(false));
    }, [load]),
  );

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={palette.accentText} />
      </View>
    );
  }

  return (
    <TabPage index={3}>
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
              await load();
              setRefreshing(false);
            }}
            tintColor={palette.accentText}
          />
        }
      >
        <ScreenTitle title="For You" />
        <View style={styles.memories}>
          <MemoryCarousel memories={memories} />
        </View>
        <View style={styles.content}>

        {/* ---- People ------------------------------------------------------ */}
        {people.length > 0 && (
          <View style={styles.section}>
            <SectionTitle>People</SectionTitle>
            <ScrollView horizontal style={styles.bleed} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.peopleRow}>
              {people.map((person) => (
                <PressableScale
                  key={person.id}
                  style={styles.person}
                  onPress={() => router.push(`/person/${person.id}`)}
                >
                  <View style={styles.avatar}>
                    {person.coverFaceId && auth ? (
                      <Image
                        source={mediaSource(auth, `/people/faces/${person.coverFaceId}/thumbnail`)}
                        onError={retryMediaAuth}
                        style={styles.avatarImage}
                        contentFit="cover"
                        transition={160}
                        cachePolicy="memory-disk"
                      />
                    ) : (
                      <Ionicons name="person" size={22} color={palette.textTertiary} />
                    )}
                  </View>
                  <Text style={styles.personName} numberOfLines={1}>
                    {person.name ?? 'Unnamed'}
                  </Text>
                </PressableScale>
              ))}
            </ScrollView>
            {suggestionCount > 0 && (
              <PressableScale style={styles.suggestions} onPress={() => router.push('/people-suggestions')}>
                <Ionicons name="git-merge-outline" size={18} color={palette.accentText} />
                <Text style={styles.suggestionsText}>
                  Same person? {suggestionCount} suggested merge{suggestionCount === 1 ? '' : 's'}
                </Text>
                <Ionicons name="chevron-forward" size={16} color={palette.textTertiary} />
              </PressableScale>
            )}
          </View>
        )}

        {/* ---- Groups of people ------------------------------------------- */}
        {people.length > 0 && (
          <View style={styles.section}>
            <SectionTitle>Groups</SectionTitle>
            <ScrollView horizontal style={styles.bleed} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.peopleRow}>
              {groups.map((group) => (
                <PressableScale key={group.id} style={styles.group} onPress={() => router.push(`/group/${group.id}`)}>
                  <View style={styles.groupCover}>
                    {group.coverAssetId && auth ? (
                      <Image
                        source={mediaSource(auth, `/assets/${group.coverAssetId}/thumbnail`)}
                        onError={retryMediaAuth}
                        style={styles.avatarImage}
                        contentFit="cover"
                        transition={160}
                        cachePolicy="memory-disk"
                      />
                    ) : (
                      <Ionicons name="people" size={26} color={palette.textTertiary} />
                    )}
                  </View>
                  <Text style={styles.groupName} numberOfLines={1}>
                    {group.name}
                  </Text>
                  <Text style={styles.groupCount}>{group.assetCount}</Text>
                </PressableScale>
              ))}
              <PressableScale style={styles.group} onPress={() => router.push('/group-edit')}>
                <View style={[styles.groupCover, styles.groupNew]}>
                  <Ionicons name="add" size={28} color={palette.accentText} />
                </View>
                <Text style={styles.groupName}>New group</Text>
              </PressableScale>
            </ScrollView>
          </View>
        )}

        {/* ---- Where they were taken --------------------------------------- */}
        <View style={styles.section}>
          <SectionTitle>Places</SectionTitle>
          <PressableScale
            style={styles.map}
            scaleTo={0.98}
            onPress={() => router.push('/places')}
            accessibilityRole="button"
            accessibilityLabel="Places. Opens the map of where your photos were taken"
          >
            {places.length > 0 ? (
              <PlacesMap points={places} still />
            ) : (
              <View style={styles.mapEmpty}>
                <Ionicons name="location-outline" size={26} color={palette.accentText} />
                <Text style={styles.mapEmptyText}>Photos taken with location turned on show up here.</Text>
              </View>
            )}
            <View style={styles.mapEdge} pointerEvents="none" />
          </PressableScale>
        </View>

        {/* ---- Collections, as tiles ------------------------------------- */}
        <View style={styles.tiles}>
          <PressableScale style={styles.tile} onPress={() => router.push('/collection/favorites')}>
            {favourite && auth ? (
              <>
                <Image
                  source={mediaSource(auth, `/assets/${favourite.id}/preview`, favourite.updatedAt)}
                  placeholder={mediaSource(auth, `/assets/${favourite.id}/thumbnail`, favourite.updatedAt)}
                  placeholderContentFit="cover"
                  onError={retryMediaAuth}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  transition={160}
                  cachePolicy="memory-disk"
                />
                <Scrim from="bottom" opacity={0.7} />
              </>
            ) : null}
            <TileLabel icon="heart" label="Favourites" onPhoto={!!favourite && !!auth} palette={palette} />
          </PressableScale>
          <PressableScale style={styles.tile} onPress={() => router.push('/copies')}>
            <GlassBox radius={TILE_RADIUS} style={StyleSheet.absoluteFill}>
              <TileLabel icon="copy-outline" label="Copies" palette={palette} />
            </GlassBox>
          </PressableScale>
        </View>

        {/* ---- Places you go on purpose ------------------------------------ */}
        <View style={styles.links}>
          <PressableScale style={styles.link} onPress={() => router.push('/collection/archive')}>
            <Ionicons name="archive-outline" size={16} color={palette.textSecondary} />
            <Text style={styles.linkText}>Archive</Text>
          </PressableScale>
          <PressableScale style={styles.link} onPress={() => router.push('/secure')}>
            <Ionicons name="lock-closed-outline" size={16} color={palette.textSecondary} />
            <Text style={styles.linkText}>Secure folder</Text>
          </PressableScale>
          <PressableScale style={styles.link} onPress={() => router.push('/collection/trash')}>
            <Ionicons name="trash-outline" size={16} color={palette.textSecondary} />
            <Text style={styles.linkText}>Trash</Text>
          </PressableScale>
        </View>
        </View>
      </Reanimated.ScrollView>
    </TabPage>
  );
}

/** A tile's name in its corner: white over a photo, the theme's colours otherwise. */
function TileLabel({
  icon,
  label,
  onPhoto = false,
  palette,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPhoto?: boolean;
  palette: ReturnType<typeof useSession>['palette'];
}) {
  const color = onPhoto ? '#fff' : palette.textPrimary;
  return (
    <View style={{ position: 'absolute', left: spacing.lg, bottom: 14, right: spacing.lg, gap: 5 }}>
      <Ionicons name={icon} size={20} color={onPhoto ? '#fff' : palette.accentText} />
      <Text style={{ fontSize: fontSize.md, fontWeight: '600', color }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const TILE_RADIUS = 24;
const MAP_RADIUS = 28;

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1 },
    content: { paddingHorizontal: spacing.lg, gap: spacing.xl + spacing.xs },
    memories: { marginBottom: spacing.lg },
    section: { gap: spacing.md },
    bleed: { marginHorizontal: -spacing.lg },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    peopleRow: { gap: spacing.md, paddingHorizontal: spacing.lg },
    suggestions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      minHeight: 48,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.full,
      backgroundColor: p.chip,
    },
    suggestionsText: { flex: 1, fontSize: fontSize.sm, fontWeight: '600', color: p.textPrimary },
    group: { width: 104 },
    groupCover: {
      width: 104,
      height: 104,
      borderRadius: radius.lg,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceRaised,
      marginBottom: spacing.xs,
    },
    groupNew: { backgroundColor: p.chip },
    groupName: { fontSize: fontSize.sm, fontWeight: '500', color: p.textPrimary },
    groupCount: { fontSize: fontSize.xs, color: p.textSecondary },
    person: { alignItems: 'center', width: 78, gap: spacing.sm },
    avatar: {
      width: 78,
      height: 78,
      borderRadius: radius.full,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceRaised,
    },
    avatarImage: { width: '100%', height: '100%' },
    personName: { fontSize: fontSize.sm, color: p.textPrimary, textAlign: 'center' },
    map: { height: 268, borderRadius: MAP_RADIUS, overflow: 'hidden', backgroundColor: p.surfaceRaised },
    mapEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.xxl },
    mapEmptyText: { fontSize: fontSize.sm, lineHeight: 20, textAlign: 'center', color: p.textSecondary },
    mapEdge: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: MAP_RADIUS,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: p.glassEdge,
    },
    tiles: { flexDirection: 'row', gap: spacing.md },
    tile: { flex: 1, height: 112, borderRadius: TILE_RADIUS, overflow: 'hidden', backgroundColor: p.chip },
    links: { flexDirection: 'row', gap: spacing.sm },
    link: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      height: 44,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.full,
      backgroundColor: p.chip,
    },
    linkText: { fontSize: fontSize.sm, color: p.textSecondary },
  });
