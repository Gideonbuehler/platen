import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { PhotoGrid } from '../../src/components/PhotoGrid';
import { api } from '../../src/lib/api';
import { getPlacePhotos } from '../../src/lib/placeSelection';
import { useSession } from '../../src/lib/session';
import { fontSize, spacing } from '../../src/lib/theme';
import type { Asset } from '../../src/types';

const BATCH = 2000;

/** The photos at one place on the map, newest first. */
export default function PlacePhotosScreen() {
  const { palette } = useSession();
  const styles = makeStyles(palette);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const ids = getPlacePhotos();
    try {
      setError(null);
      const found: Asset[] = [];
      for (let start = 0; start < ids.length; start += BATCH) {
        found.push(...(await api.lookupAssets(ids.slice(start, start + BATCH))));
      }
      setAssets(found.sort((a, b) => Date.parse(b.takenAt) - Date.parse(a.takenAt)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load these photos.');
    }
  }, []);

  useEffect(() => {
    void load().finally(() => setLoading(false));
  }, [load]);

  const count = assets.length;
  return (
    <View style={styles.root}>
      <Stack.Screen options={{ title: loading ? 'Here' : `${count} ${count === 1 ? 'photo' : 'photos'} here` }} />
      {error && <Text style={styles.error}>{error}</Text>}
      <PhotoGrid assets={assets} loading={loading} onRefresh={load} />
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    error: {
      margin: spacing.md,
      padding: spacing.md,
      borderRadius: 10,
      backgroundColor: p.dangerMuted,
      color: p.danger,
      fontSize: fontSize.sm,
    },
  });
