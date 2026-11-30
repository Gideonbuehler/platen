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
import type { Asset, Memory, PeopleGroup, Person } from '../../src/types';
import { useTabBarSpace } from '../../src/components/GlassTabBar';
import { MemoryCarousel } from '../../src/components/MemoryCarousel';
import { PressableScale } from '../../src/components/PressableScale';
import { Scrim } from '../../src/components/Scrim';

/**
 * For You: what your library has to show you, rather than a list of where
 * things are.
 *
 * "On this day" leads, as big cards that play as stories; then the people in
 * your photos and your groups of them; then the collections as tiles with
 * their own photos on. Archive and Trash are small links at the end: places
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
  const [favourite, setFavourite] = useState<Asset | null>(null);
  const [suggestionCount, setSuggestionCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const auth = useMediaAuth();

  const load = useCallback(async () => {
    const [peopleResult, memoriesResult, suggestionsResult, groupsResult, favouritesResult] = await Promise.allSettled([
      api.people(),
      api.memories(),
      api.personSuggestions(),
      api.groups(),
      api.favorites(),
    ]);
    if (peopleResult.status === 'fulfilled') setPeople(peopleResult.value);
    if (groupsResult.status === 'fulfilled') setGroups(groupsResult.value);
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
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={[styles.content, { paddingBottom: tabBarSpace }]}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
          tintColor={palette.accent}
        />
      }
    >
      <MemoryCarousel memories={memories} />

      {/* ---- People ------------------------------------------------------ */}
      {people.length > 0 && (
        <View>
          <Text style={styles.sectionTitle}>People</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.peopleRow}>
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
              <Ionicons name="git-merge-outline" size={18} color={palette.accent} />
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
        <View>
          <Text style={styles.sectionTitle}>Groups</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.peopleRow}>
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
                <Ionicons name="add" size={28} color={palette.accent} />
              </View>
              <Text style={styles.groupName}>New group</Text>
            </PressableScale>
          </ScrollView>
        </View>
      )}

      {/* ---- Collections, as tiles ------------------------------------- */}
      <View style={styles.tiles}>
        <PressableScale style={[styles.tile, styles.tileTall]} onPress={() => router.push('/collection/favorites')}>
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

        <View style={styles.tileColumn}>
          <PressableScale style={[styles.tile, styles.tileTint]} onPress={() => router.push('/places')}>
            <Ionicons name="map" size={64} color={palette.accentMuted} style={styles.tileArt} />
            <TileLabel icon="location" label="Places" palette={palette} />
          </PressableScale>
          <PressableScale style={styles.tile} onPress={() => router.push('/duplicates')}>
            <Ionicons name="copy" size={64} color={palette.surfaceHover} style={styles.tileArt} />
            <TileLabel icon="copy-outline" label="Lookalikes" palette={palette} />
          </PressableScale>
        </View>
      </View>

      {/* ---- Places you go on purpose ------------------------------------ */}
      <View style={styles.links}>
        <PressableScale style={styles.link} onPress={() => router.push('/collection/archive')}>
          <Ionicons name="archive-outline" size={16} color={palette.textSecondary} />
          <Text style={styles.linkText}>Archive</Text>
        </PressableScale>
        <PressableScale style={styles.link} onPress={() => router.push('/collection/trash')}>
          <Ionicons name="trash-outline" size={16} color={palette.textSecondary} />
          <Text style={styles.linkText}>Trash</Text>
        </PressableScale>
      </View>
    </ScrollView>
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
    <View style={{ position: 'absolute', left: spacing.md, bottom: spacing.md, right: spacing.md, gap: 4 }}>
      <Ionicons name={icon} size={20} color={onPhoto ? '#fff' : palette.accent} />
      <Text style={{ fontSize: fontSize.md, fontWeight: '600', color }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    content: { padding: spacing.md, gap: spacing.lg, paddingBottom: spacing.xxl },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceBase,
    },
    sectionTitle: {
      marginBottom: spacing.sm,
      fontSize: fontSize.md,
      fontWeight: '600',
      color: p.textPrimary,
    },
    peopleRow: { gap: spacing.md, paddingRight: spacing.md },
    suggestions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginTop: spacing.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.md,
      backgroundColor: p.accentMuted,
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
    groupNew: { backgroundColor: p.accentMuted },
    groupName: { fontSize: fontSize.sm, fontWeight: '500', color: p.textPrimary },
    groupCount: { fontSize: fontSize.xs, color: p.textSecondary },
    person: { alignItems: 'center', width: 68, gap: spacing.xs },
    avatar: {
      width: 64,
      height: 64,
      borderRadius: radius.full,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceRaised,
    },
    avatarImage: { width: '100%', height: '100%' },
    personName: { fontSize: fontSize.xs, color: p.textSecondary, textAlign: 'center' },
    tiles: { flexDirection: 'row', gap: spacing.sm, height: 2 * 132 + spacing.sm },
    tileColumn: { flex: 1, gap: spacing.sm },
    tile: {
      flex: 1,
      borderRadius: radius.lg,
      overflow: 'hidden',
      backgroundColor: p.surfaceRaised,
      borderWidth: 1,
      borderColor: p.borderSubtle,
    },
    tileTall: { flex: 1 },
    tileTint: { backgroundColor: p.accentMuted },
    tileArt: { position: 'absolute', top: spacing.sm, right: spacing.sm },
    links: { flexDirection: 'row', gap: spacing.sm },
    link: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.full,
      backgroundColor: p.surfaceRaised,
    },
    linkText: { fontSize: fontSize.sm, color: p.textSecondary },
  });
