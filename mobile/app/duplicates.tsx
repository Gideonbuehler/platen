import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { PressableScale } from '../src/components/PressableScale';
import { api } from '../src/lib/api';
import { deleteEverywhere } from '../src/lib/deleteMedia';
import { showAlert, showError, showToast } from '../src/lib/dialog';
import { announceChange } from '../src/lib/galleryChanges';
import { dayLabel } from '../src/lib/gridRows';
import { useMediaAuth } from '../src/lib/mediaAuth';
import { mediaSource } from '../src/lib/mediaSource';
import { haptic } from '../src/lib/nativeMedia';
import { useSession } from '../src/lib/session';
import { fontSize, radius, spacing } from '../src/lib/theme';
import type { Asset } from '../src/types';

/**
 * Lookalikes: bursts, retakes and the same shot saved twice, found by the
 * server. Each group starts with the one Platen would keep (a favourite, else
 * the most pixels); tap another to keep that one instead. Deleting moves the
 * rest to the trash, Platen's and the phone's, so it can be undone.
 */

const THUMB = 104;

const items = (count: number) => `${count} ${count === 1 ? 'photo' : 'photos'}`;

export default function DuplicatesScreen() {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const auth = useMediaAuth();

  const [groups, setGroups] = useState<Asset[][] | null>(null);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The one to keep in each group, by its first photo's id; the server's choice unless changed.
  const [keepers, setKeepers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    api
      .duplicates()
      .then((response) => {
        setAvailable(response.available);
        setGroups(response.groups);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not look for lookalikes.'));
  }, []);

  const keeperOf = useCallback((group: Asset[]) => keepers[group[0]!.id] ?? group[0]!.id, [keepers]);
  const extras = useCallback((group: Asset[]) => group.filter((asset) => asset.id !== keeperOf(group)), [keeperOf]);

  /** Deletes these, and takes the groups they emptied off the list. */
  const remove = useCallback(async (toDelete: Asset[], key: string) => {
    setBusy(key);
    try {
      const outcome = await deleteEverywhere(toDelete);
      if (!outcome) return;
      announceChange({ removed: outcome.removed });
      const gone = new Set(outcome.removed);
      setGroups((current) =>
        (current ?? [])
          .map((group) => group.filter((asset) => !gone.has(asset.id)))
          .filter((group) => group.length > 1),
      );
      showToast(`Deleted ${items(outcome.removed.length)}`, { tone: 'success' });
    } catch (err) {
      showError('Could not delete them', err);
    } finally {
      setBusy(null);
    }
  }, []);

  const total = (groups ?? []).reduce((sum, group) => sum + group.length - 1, 0);

  const cleanUpAll = () =>
    showAlert(
      `Delete ${items(total)}?`,
      'The one marked Keep stays in each group. The rest go to Platen’s trash for 30 days, and to this phone’s trash if they are on it.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void remove((groups ?? []).flatMap(extras), 'all') },
      ],
      { icon: 'copy-outline', tone: 'danger' },
    );

  if (error || !groups) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: 'Lookalikes' }} />
        {error ? <Text style={styles.message}>{error}</Text> : <ActivityIndicator color={palette.accent} />}
      </View>
    );
  }

  if (!available || groups.length === 0) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: 'Lookalikes' }} />
        <Ionicons name={available ? 'checkmark-circle-outline' : 'sparkles-outline'} size={36} color={palette.textTertiary} />
        <Text style={styles.message}>
          {available
            ? 'No lookalikes. Bursts and retakes of the same shot show up here.'
            : 'Finding lookalikes needs the server’s machine learning turned on, the same that powers search.'}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ title: 'Lookalikes' }} />
      <FlatList
        data={groups}
        keyExtractor={(group) => group[0]!.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={styles.summary}>
            <Text style={styles.summaryText}>
              {groups.length} {groups.length === 1 ? 'group' : 'groups'} · {items(total)} you could delete
            </Text>
            <PressableScale onPress={cleanUpAll} disabled={busy !== null} style={styles.cleanAll}>
              {busy === 'all' ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text style={styles.cleanAllText}>Clean up all</Text>
              )}
            </PressableScale>
          </View>
        }
        renderItem={({ item: group }) => {
          const keep = keeperOf(group);
          const key = group[0]!.id;
          return (
            <View style={styles.card}>
              <Text style={styles.date}>{dayLabel(group[0]!.takenAt, group[0]!.takenAtOffset)}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photos}>
                {group.map((asset) => {
                  const kept = asset.id === keep;
                  return (
                    <PressableScale
                      key={asset.id}
                      scaleTo={0.96}
                      onPress={() => {
                        haptic('tick');
                        setKeepers((current) => ({ ...current, [key]: asset.id }));
                      }}
                      style={[styles.photo, kept && styles.photoKept]}
                      accessibilityLabel={kept ? 'Kept' : 'Keep this one instead'}
                    >
                      <Image
                        source={mediaSource(auth, `/assets/${asset.id}/thumbnail`, asset.updatedAt)}
                        style={[styles.image, !kept && styles.imageDropped]}
                        contentFit="cover"
                        cachePolicy="memory-disk"
                        transition={150}
                      />
                      <View style={[styles.badge, kept ? styles.badgeKeep : styles.badgeDrop]}>
                        <Ionicons name={kept ? 'checkmark' : 'trash-outline'} size={12} color="#fff" />
                        {kept && <Text style={styles.badgeText}>Keep</Text>}
                      </View>
                    </PressableScale>
                  );
                })}
              </ScrollView>
              <PressableScale
                onPress={() => void remove(extras(group), key)}
                disabled={busy !== null}
                style={styles.groupButton}
              >
                {busy === key ? (
                  <ActivityIndicator size="small" color={palette.danger} />
                ) : (
                  <Text style={styles.groupButtonText}>Delete {items(group.length - 1)}</Text>
                )}
              </PressableScale>
            </View>
          );
        }}
      />
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.md,
      padding: spacing.xxl,
      backgroundColor: p.surfaceBase,
    },
    message: { color: p.textSecondary, fontSize: fontSize.md, textAlign: 'center', lineHeight: 22 },
    list: { padding: spacing.md, gap: spacing.md },
    summary: { gap: spacing.sm, marginBottom: spacing.sm },
    summaryText: { color: p.textSecondary, fontSize: fontSize.sm },
    cleanAll: {
      alignSelf: 'flex-start',
      height: 40,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.full,
      backgroundColor: p.danger,
      justifyContent: 'center',
    },
    cleanAllText: { color: '#fff', fontWeight: '600', fontSize: fontSize.sm },
    card: {
      padding: spacing.md,
      gap: spacing.sm,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
    },
    date: { color: p.textPrimary, fontWeight: '600', fontSize: fontSize.sm },
    photos: { gap: spacing.sm },
    photo: { width: THUMB, height: THUMB, borderRadius: radius.md, overflow: 'hidden', borderWidth: 2, borderColor: 'transparent' },
    photoKept: { borderColor: p.accent },
    image: { width: '100%', height: '100%' },
    imageDropped: { opacity: 0.55 },
    badge: {
      position: 'absolute',
      left: 6,
      top: 6,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 6,
      height: 20,
      borderRadius: radius.full,
    },
    badgeKeep: { backgroundColor: p.accent },
    badgeDrop: { backgroundColor: 'rgba(0,0,0,0.55)' },
    badgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },
    groupButton: { alignSelf: 'flex-end', paddingVertical: spacing.xs, paddingHorizontal: spacing.sm },
    groupButtonText: { color: p.danger, fontWeight: '600', fontSize: fontSize.sm },
  });
