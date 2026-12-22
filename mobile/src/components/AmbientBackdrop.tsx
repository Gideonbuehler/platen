import { memo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Image, type ImageSource } from 'expo-image';

/** Drawn this many times smaller and scaled up: out of focus already, and quick to blur. */
const SHRINK = 8;

/**
 * Behind the photo in the viewer: the photo itself, far out of focus and
 * dimmed, so the glass over it has its colours to show. One photo's fades into
 * the next as a swipe settles.
 */
export const AmbientBackdrop = memo(function AmbientBackdrop({ source }: { source: ImageSource | undefined }) {
  const { width, height } = useWindowDimensions();
  const small = { width: width / SHRINK, height: height / SHRINK };
  return (
    <View style={[StyleSheet.absoluteFill, styles.clip]} pointerEvents="none">
      <Image
        source={source}
        blurRadius={8}
        contentFit="cover"
        transition={350}
        cachePolicy="memory-disk"
        style={[
          styles.photo,
          small,
          { left: (width - small.width) / 2, top: (height - small.height) / 2, transform: [{ scale: SHRINK * 1.3 }] },
        ]}
      />
      <View style={[StyleSheet.absoluteFill, styles.dim]} />
    </View>
  );
});

const styles = StyleSheet.create({
  clip: { overflow: 'hidden', backgroundColor: '#07060c' },
  photo: { position: 'absolute', opacity: 0.5 },
  dim: { backgroundColor: 'rgba(9,6,20,0.42)' },
});
