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
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { FaceAvatar } from '../../src/components/FaceAvatar';
import { PhotoGrid } from '../../src/components/PhotoGrid';
import { PressableScale } from '../../src/components/PressableScale';
import { api } from '../../src/lib/api';
import { useSession } from '../../src/lib/session';
import { fontSize, radius, spacing } from '../../src/lib/theme';
import type { Asset, PeopleGroup, Person, SearchStatus } from '../../src/types';
import { useTabBarSpace } from '../../src/components/GlassTabBar';

/** Teaches what semantic search can do; an empty box teaches nothing. */
const SUGGESTIONS = [
  'sunset over water',
  'snow on mountains',
  'birthday cake',
  'dog on a beach',
  'city at night',
  'a plate of food',
];

export default function SearchScreen() {
  const tabBarSpace = useTabBarSpace();
  const { palette } = useSession();
  const styles = makeStyles(palette);

  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Asset[]>([]);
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
    const timer = setTimeout(() => setQuery(input.trim()), 400);
    return () => clearTimeout(timer);
  }, [input]);

  useEffect(() => {
    if (query.length === 0) {
      // A search still running when the field was cleared is cancelled below
      // and never clears the spinner itself.
      setSearching(false);
      setResults([]);
      setError(null);
      return;
    }

    let cancelled = false;
    setSearching(true);

    void (async () => {
      try {
        setError(null);
        // Falls back to metadata search when the server has ML switched off,
        // so the tab is never simply dead.
        const found = status?.enabled
          ? (await api.search(query)).map((hit) => hit.asset)
          : await api.searchMetadata(query);
        if (!cancelled) setResults(found);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Search failed.');
      } finally {
        if (!cancelled) setSearching(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [query, status?.enabled]);

  const semantic = status?.enabled ?? false;

  return (
    <View style={styles.root}>
      <View style={styles.field}>
        <Ionicons name="search" size={18} color={palette.textTertiary} />
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder={semantic ? 'Describe a photo' : 'Filename, camera, place'}
          placeholderTextColor={palette.textTertiary}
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

      {error && <Text style={styles.error}>{error}</Text>}

      {query.length === 0 ? (
        <ScrollView contentContainerStyle={[styles.suggestions, { paddingBottom: tabBarSpace }]}>
          <Text style={styles.suggestionsLabel}>Try searching for…</Text>
          <View style={styles.chips}>
            {SUGGESTIONS.map((suggestion) => (
              <Pressable key={suggestion} style={styles.chip} onPress={() => setInput(suggestion)}>
                <Text style={styles.chipText}>{suggestion}</Text>
              </Pressable>
            ))}
          </View>

          {!semantic && (
            <Text style={styles.notice}>
              Natural-language search is off on this server, so this searches filenames and camera
              details only.
            </Text>
          )}
        </ScrollView>
      ) : (
        <PhotoGrid
          bottomSpace={tabBarSpace}
          assets={results}
          // Results are ranked by relevance, so grouping them by date would
          // scatter the best matches down the page.
          groupByDate={false}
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
                  <Text style={styles.count}>
                    {results.length} {results.length === 1 ? 'photo' : 'photos'}
                  </Text>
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
                  {semantic
                    ? 'Try describing the scene differently — colours, objects, or the place.'
                    : 'Try part of a filename, or a camera model.'}
                </Text>
              </View>
            )
          }
        />
      )}
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    field: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      margin: spacing.md,
      paddingHorizontal: spacing.md,
      height: 44,
      borderRadius: radius.full,
      backgroundColor: p.surfaceRaised,
      borderWidth: 1,
      borderColor: p.borderSubtle,
    },
    input: { flex: 1, color: p.textPrimary, fontSize: fontSize.md },
    count: {
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
      fontSize: fontSize.sm,
      color: p.textTertiary,
    },
    notice: {
      marginHorizontal: spacing.md,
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
    suggestions: { padding: spacing.md, gap: spacing.md },
    suggestionsLabel: { fontSize: fontSize.sm, color: p.textSecondary },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    chip: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.full,
      backgroundColor: p.surfaceRaised,
      borderWidth: 1,
      borderColor: p.borderSubtle,
    },
    chipText: { fontSize: fontSize.sm, color: p.textSecondary },
    matches: { paddingTop: spacing.sm, gap: spacing.sm },
    matchLabel: { paddingHorizontal: spacing.md, fontSize: fontSize.sm, fontWeight: '600', color: p.textSecondary },
    matchRow: { gap: spacing.md, paddingHorizontal: spacing.md },
    match: { alignItems: 'center', width: 64, gap: 4 },
    matchName: { fontSize: fontSize.xs, color: p.textPrimary },
    groupChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingHorizontal: spacing.md,
      height: 36,
      borderRadius: radius.full,
      backgroundColor: p.accentMuted,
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
