import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { useMediaAuth } from '../lib/mediaAuth';
import { parsePlacesMessage, placesMapHtml, showPlacesScript } from '../lib/placesMap';
import { useSession } from '../lib/session';
import type { PlacePoint } from '../types';

/**
 * The map of where photos were taken (lib/placesMap), filling its parent.
 * `still` is the picture of it on For You: it cannot be moved, and leaves
 * touches to whatever it is in.
 */
export function PlacesMap({
  points,
  still = false,
  onOpen,
}: {
  points: PlacePoint[] | null;
  still?: boolean;
  onOpen?: (ids: string[]) => void;
}) {
  const { palette, isDark } = useSession();
  const auth = useMediaAuth();
  const web = useRef<WebView>(null);
  const [pageReady, setPageReady] = useState(false);

  useEffect(() => {
    if (pageReady && points && auth?.token) web.current?.injectJavaScript(showPlacesScript(points, auth.base, auth.token));
  }, [pageReady, points, auth]);

  const html = useMemo(
    () => placesMapHtml({ dark: isDark, background: palette.surfaceBase, accent: palette.accentStrong, still }),
    [isDark, palette.surfaceBase, palette.accentStrong, still],
  );

  return (
    <View style={styles.fill} pointerEvents={still ? 'none' : 'auto'}>
      <WebView
        ref={web}
        // The server's address as the page's origin: OpenStreetMap asks that
        // tile requests say where they come from.
        source={{ html, baseUrl: auth?.base }}
        originWhitelist={['*']}
        mixedContentMode="always"
        scrollEnabled={!still}
        style={[styles.fill, { backgroundColor: palette.surfaceBase }]}
        onMessage={(event) => {
          const message = parsePlacesMessage(event.nativeEvent.data);
          if (message?.type === 'loaded') setPageReady(true);
          else if (message?.type === 'open') onOpen?.(message.ids);
        }}
      />
      {(!points || !pageReady) && (
        <View style={styles.loading} pointerEvents="none">
          <ActivityIndicator color={palette.accentText} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
});
