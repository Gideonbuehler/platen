import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { WebView } from 'react-native-webview';
import { api } from '../../src/lib/api';
import { useMediaAuth } from '../../src/lib/mediaAuth';
import { setPlacePhotos } from '../../src/lib/placeSelection';
import { parsePlacesMessage, placesMapHtml, showPlacesScript } from '../../src/lib/placesMap';
import { useSession } from '../../src/lib/session';
import { fontSize, spacing } from '../../src/lib/theme';
import type { PlacePoint } from '../../src/types';

/**
 * Places: a map of where the photos were taken. Photos gather into pins
 * showing the newest one and how many are there; tapping a pin opens them.
 * The map itself is a small web page (src/lib/placesMap.ts).
 */
export default function PlacesScreen() {
  const { palette, isDark } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const router = useRouter();
  const auth = useMediaAuth();
  const web = useRef<WebView>(null);

  const [points, setPoints] = useState<PlacePoint[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pageReady, setPageReady] = useState(false);

  useEffect(() => {
    api
      .places()
      .then(setPoints)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load places.'));
  }, []);

  useEffect(() => {
    if (pageReady && points && auth?.token) web.current?.injectJavaScript(showPlacesScript(points, auth.base, auth.token));
  }, [pageReady, points, auth]);

  const html = useMemo(
    () => placesMapHtml({ dark: isDark, background: palette.surfaceBase, accent: palette.accent }),
    [isDark, palette.surfaceBase, palette.accent],
  );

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
        <>
          <WebView
            ref={web}
            // The server's address as the page's origin: OpenStreetMap asks that
            // tile requests say where they come from.
            source={{ html, baseUrl: auth?.base }}
            originWhitelist={['*']}
            mixedContentMode="always"
            style={styles.map}
            onMessage={(event) => {
              const message = parsePlacesMessage(event.nativeEvent.data);
              if (message?.type === 'loaded') setPageReady(true);
              else if (message?.type === 'open') {
                setPlacePhotos(message.ids);
                router.push('/places/photos');
              }
            }}
          />
          {(!points || !pageReady) && (
            <View style={styles.loading} pointerEvents="none">
              <ActivityIndicator color={palette.accent} />
            </View>
          )}
        </>
      )}
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    map: { flex: 1, backgroundColor: p.surfaceBase },
    loading: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
    message: {
      padding: spacing.xxl,
      textAlign: 'center',
      color: p.textSecondary,
      fontSize: fontSize.md,
      lineHeight: 22,
    },
  });
