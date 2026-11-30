import { useState } from 'react';
import { Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ZoomableImage } from '../src/components/ZoomableImage';
import { Scrim } from '../src/components/Scrim';
import { spacing } from '../src/lib/theme';

/**
 * A photo or video another app asked Platen to open ("Open with Platen").
 *
 * Android says only where the file is, not what it is, so it is tried as a
 * photo first and played as a video if it will not decode as one.
 */

const VIDEO_EXTENSIONS = /\.(mp4|m4v|mov|3gp|webm|mkv)$/i;

function OpenedVideo({ uri, width, height }: { uri: string; width: number; height: number }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
    instance.play();
  });
  return <VideoView player={player} style={{ width, height }} contentFit="contain" nativeControls allowsFullscreen />;
}

export default function OpenScreen() {
  const { uri } = useLocalSearchParams<{ uri?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = Dimensions.get('window');
  const [isVideo, setIsVideo] = useState(() => VIDEO_EXTENSIONS.test(uri ?? ''));
  const [chrome, setChrome] = useState(true);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />

      {!uri ? (
        <Text style={styles.message}>Nothing to show.</Text>
      ) : isVideo ? (
        <OpenedVideo uri={uri} width={width} height={height} />
      ) : (
        <ZoomableImage
          source={{ uri }}
          width={width}
          height={height}
          active
          recyclingKey={uri}
          onTap={() => setChrome((visible) => !visible)}
          onZoomedChange={() => {}}
          onError={() => setIsVideo(true)}
        />
      )}

      {chrome && (
        <View style={[styles.topBar, { paddingTop: insets.top + spacing.sm }]}>
          <Scrim from="top" opacity={0.65} />
          <Pressable onPress={close} hitSlop={12} style={styles.iconButton} accessibilityLabel="Close">
            <Ionicons name="close" size={26} color="#fff" />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
  message: { color: '#fff' },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
  },
  iconButton: { padding: spacing.xs },
});
