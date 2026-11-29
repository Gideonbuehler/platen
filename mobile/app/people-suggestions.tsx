import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { api } from '../src/lib/api';
import { retryMediaAuth, useMediaAuth } from '../src/lib/mediaAuth';
import { mediaSource } from '../src/lib/mediaSource';
import { useSession } from '../src/lib/session';
import { fontSize, radius, spacing } from '../src/lib/theme';
import type { Person, PersonMergeSuggestion } from '../src/types';

/**
 * "Same person?": groups the face grouping kept apart that look alike.
 * Merge folds the second into the first (the named one, else the larger);
 * "Not the same" is remembered so the pair is not suggested again.
 */
export default function PeopleSuggestionsScreen() {
  const { palette } = useSession();
  const styles = makeStyles(palette);
  const auth = useMediaAuth();

  const [suggestions, setSuggestions] = useState<PersonMergeSuggestion[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSuggestions(await api.personSuggestions());
    } catch (err) {
      setSuggestions([]);
      Alert.alert('Could not load suggestions', err instanceof Error ? err.message : 'Unknown error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (suggestion: PersonMergeSuggestion, kind: 'merge' | 'dismiss') => {
    const key = `${suggestion.keep.id}-${suggestion.merge.id}`;
    setBusy(key);
    try {
      if (kind === 'merge') await api.mergePeople(suggestion.keep.id, [suggestion.merge.id]);
      else await api.dismissPersonSuggestion(suggestion.keep.id, suggestion.merge.id);
      // Merging changes the other pairs, so ask the server rather than guess.
      await load();
    } catch (err) {
      Alert.alert('Something went wrong', err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setBusy(null);
    }
  };

  const face = (person: Person) => (
    <View style={styles.face}>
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
          <Ionicons name="person" size={26} color={palette.textTertiary} />
        )}
      </View>
      <Text style={styles.name} numberOfLines={1}>
        {person.name ?? 'Unnamed'}
      </Text>
      <Text style={styles.count}>
        {person.assetCount.toLocaleString()} {person.assetCount === 1 ? 'photo' : 'photos'}
      </Text>
    </View>
  );

  if (!suggestions) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.root}
      contentContainerStyle={styles.content}
      data={suggestions}
      keyExtractor={(s) => `${s.keep.id}-${s.merge.id}`}
      ListEmptyComponent={
        <View style={styles.empty}>
          <Ionicons name="people-outline" size={36} color={palette.textTertiary} />
          <Text style={styles.emptyText}>No suggestions right now.</Text>
        </View>
      }
      renderItem={({ item }) => {
        const key = `${item.keep.id}-${item.merge.id}`;
        return (
          <View style={styles.card}>
            <View style={styles.pair}>
              {face(item.keep)}
              <Text style={styles.plus}>+</Text>
              {face(item.merge)}
            </View>
            <View style={styles.actions}>
              <Pressable
                style={[styles.button, styles.primary, busy !== null && styles.disabled]}
                disabled={busy !== null}
                onPress={() => void act(item, 'merge')}
              >
                {busy === key ? (
                  <ActivityIndicator color={palette.accentContrast} />
                ) : (
                  <Text style={styles.primaryText}>Merge</Text>
                )}
              </Pressable>
              <Pressable
                style={[styles.button, styles.secondary, busy !== null && styles.disabled]}
                disabled={busy !== null}
                onPress={() => void act(item, 'dismiss')}
              >
                <Text style={styles.secondaryText}>Not the same</Text>
              </Pressable>
            </View>
          </View>
        );
      }}
    />
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: p.surfaceBase },
    content: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
    card: {
      padding: spacing.lg,
      gap: spacing.lg,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
      borderWidth: 1,
      borderColor: p.borderSubtle,
    },
    pair: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.lg },
    plus: { fontSize: fontSize.lg, color: p.textTertiary },
    face: { alignItems: 'center', gap: spacing.xs, width: 110 },
    avatar: {
      width: 72,
      height: 72,
      borderRadius: radius.full,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceHover,
    },
    avatarImage: { width: '100%', height: '100%' },
    name: { fontSize: fontSize.sm, fontWeight: '600', color: p.textPrimary },
    count: { fontSize: fontSize.xs, color: p.textTertiary },
    actions: { flexDirection: 'row', gap: spacing.sm },
    button: { flex: 1, alignItems: 'center', paddingVertical: spacing.md, borderRadius: radius.md },
    primary: { backgroundColor: p.accent },
    primaryText: { fontSize: fontSize.md, fontWeight: '600', color: p.accentContrast },
    secondary: { backgroundColor: p.surfaceHover },
    secondaryText: { fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary },
    disabled: { opacity: 0.6 },
    empty: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xxl },
    emptyText: { fontSize: fontSize.sm, color: p.textSecondary },
  });
