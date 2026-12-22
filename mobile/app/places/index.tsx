import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { PlacesMap } from '../../src/components/PlacesMap';
import { api } from '../../src/lib/api';
import { setPlacePhotos } from '../../src/lib/placeSelection';
import { useSession } from '../../src/lib/session';
import { fontSize, spacing } from '../../src/lib/theme';
import type { PlacePoint } from '../../src/types';

/**
 * Places: a map of where the photos were taken. Photos gather into pins
 * showing the newest one and how many are there; tapping a pin opens them.
 * The map itself is a small web page (components/PlacesMap).
 */
export default function PlacesScreen() {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const router = useRouter();

  const [points, setPoints] = useState<PlacePoint[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .places()
      .then(setPoints)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load places.'));
  }, []);

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ title: 'Places' }} />
      {error ? (
        <Text style={styles.message}>{error}</Text>
      ) : points && points.length === 0 ? (
        <Text style={styles.message}>
          None of your photos say where they were taken yet. Photos taken with location turned on show up here.
        </Text>
      ) : (
        <PlacesMap
          points={points}
          onOpen={(ids) => {
            setPlacePhotos(ids);
            router.push('/places/photos');
          }}
        />
      )}
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    message: {
      padding: spacing.xxl,
      textAlign: 'center',
      color: p.textSecondary,
      fontSize: fontSize.md,
      lineHeight: 22,
    },
  });
