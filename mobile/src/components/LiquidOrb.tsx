import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Reanimated, {
  useAnimatedStyle,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { duration, easeIn, easeInOut, easeOut } from '../lib/motion';
import type { Palette } from '../lib/theme';

/**
 * How much of the library is backed up, as a glass of liquid: the level is
 * the share backed up, and its surface drifts in a slow wave. While a backup
 * runs the wave quickens, each photo being sent drops in from above, and a
 * faint ring spreads out as it lands.
 *
 * The wave is two large rounded squares turning behind a round window: where
 * their edges cross the window they read as a moving surface. Everything runs
 * on the UI thread. With Reduce motion on, the level is still shown, but the
 * surface stays still and nothing drops in.
 */

/** Degrees per second the wave turns: idle, and while a backup runs. */
const CALM = 360 / 10;
const LIVELY = 360 / 3.5;

/** Above the window: room for a photo to drop from. */
export const DROP_SPACE = 30;
const DROP_SIZE = 44;

export function LiquidOrb({
  progress,
  active = false,
  size = 152,
  palette,
  drop,
  children,
}: {
  /** 0 to 1. */
  progress: number;
  /** A backup is running. */
  active?: boolean;
  size?: number;
  palette: Palette;
  /** The photo being sent: a new `key` drops it in. */
  drop?: { key: string; uri: string } | null;
  /** Shown in the middle, over the liquid. */
  children?: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const side = size * 2.2;
  const amplitude = side * 0.025;

  const level = useSharedValue(clamp(progress));
  const angle = useSharedValue(0);
  const speed = useSharedValue(active ? LIVELY : CALM);
  const ripple = useSharedValue(1);

  useEffect(() => {
    level.value = withTiming(clamp(progress), { duration: 900, easing: easeInOut });
  }, [progress, level]);

  useEffect(() => {
    speed.value = withTiming(active ? LIVELY : CALM, { duration: 900, easing: easeInOut });
  }, [active, speed]);

  useFrameCallback((frame) => {
    const elapsed = frame.timeSincePreviousFrame ?? 16;
    angle.value = (angle.value + (speed.value * elapsed) / 1000) % 360;
  }, !reduceMotion);

  // A ring as each photo lands.
  const dropKey = drop?.key;
  useEffect(() => {
    if (!dropKey || reduceMotion) return;
    ripple.value = withDelay(420, withSequence(withTiming(0, { duration: 0 }), withTiming(1, { duration: 900, easing: easeOut })));
  }, [dropKey, reduceMotion, ripple]);

  // The top of the squares, for the surface to sit at `level`: hidden below
  // the window when empty, over the top of it when full.
  const top = (offset: number) => {
    'worklet';
    const surface = (size + 2 * amplitude) * (1 - level.value) - amplitude;
    return surface + side * 0.02 + offset;
  };

  const backWave = useAnimatedStyle(() => ({
    transform: [{ translateY: top(-3) }, { rotate: `${angle.value * 0.8 + 70}deg` }],
  }));
  const frontWave = useAnimatedStyle(() => ({
    transform: [{ translateY: top(0) }, { rotate: `${angle.value}deg` }],
  }));
  const ring = useAnimatedStyle(() => ({
    opacity: 0.35 * (1 - ripple.value),
    transform: [{ scale: 1 + 0.14 * ripple.value }],
  }));

  const wave = {
    position: 'absolute' as const,
    left: (size - side) / 2,
    top: 0,
    width: side,
    height: side,
    borderRadius: side * 0.4,
  };

  return (
    <View style={{ width: size, height: size + DROP_SPACE, alignItems: 'center' }}>
      {/* Behind the window, so a dropped photo vanishes into it. */}
      {drop && !reduceMotion && <PhotoDrop key={drop.key} uri={drop.uri} orbSize={size} />}

      <View style={{ marginTop: DROP_SPACE, width: size, height: size }}>
        <Reanimated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { borderRadius: size / 2, borderWidth: 2, borderColor: palette.accent },
            ring,
          ]}
        />
        <View
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            overflow: 'hidden',
            backgroundColor: palette.surfaceHover,
            borderWidth: 1,
            borderColor: palette.borderDefault,
          }}
        >
          <Reanimated.View style={[wave, { backgroundColor: palette.accent, opacity: 0.32 }, backWave]} />
          <Reanimated.View style={[wave, { backgroundColor: palette.accent, opacity: 0.88 }, frontWave]} />
          {/* A soft highlight, so it reads as glass rather than a flat disc. */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: size * 0.08,
              left: size * 0.2,
              width: size * 0.34,
              height: size * 0.16,
              borderRadius: size,
              backgroundColor: 'rgba(255,255,255,0.10)',
              transform: [{ rotate: '-20deg' }],
            }}
          />
          <View style={[StyleSheet.absoluteFill, styles.center]}>{children}</View>
        </View>
      </View>
    </View>
  );
}

/** One photo falling into the orb: fades in above it, drops, and is gone behind its rim. */
function PhotoDrop({ uri, orbSize }: { uri: string; orbSize: number }) {
  const fall = useSharedValue(0);
  const opacity = useSharedValue(0);

  useEffect(() => {
    opacity.value = withSequence(
      withTiming(1, { duration: duration.quick, easing: easeOut }),
      withDelay(320, withTiming(0, { duration: 220, easing: easeIn })),
    );
    fall.value = withTiming(1, { duration: 700, easing: easeIn });
  }, [fall, opacity]);

  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [
      { translateY: -6 + fall.value * (DROP_SPACE + orbSize * 0.35) },
      { scale: 1 - 0.35 * fall.value },
      { rotate: `${-6 + 10 * fall.value}deg` },
    ],
  }));

  return (
    <Reanimated.View pointerEvents="none" style={[styles.drop, style]}>
      <Image source={{ uri }} style={styles.dropImage} contentFit="cover" cachePolicy="memory" />
    </Reanimated.View>
  );
}

function clamp(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  drop: {
    position: 'absolute',
    top: 0,
    width: DROP_SIZE,
    height: DROP_SIZE,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.85)',
  },
  dropImage: { width: '100%', height: '100%' },
});
