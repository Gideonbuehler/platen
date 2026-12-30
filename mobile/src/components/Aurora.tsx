import { useCallback, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import Reanimated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { tabAt } from '../lib/dock';
import { useDockBlur } from '../lib/dockBlur';
import { useSession } from '../lib/session';
import { DEFAULT_THEME, tint } from '../lib/tint';

const DARK = require('../../assets/aurora-dark.png');
const LIGHT = require('../../assets/aurora-light.png');
// The same light with no colour of its own, for the themes that are not violet,
// and the violet it has where it is strongest.
const GLOW_DARK = require('../../assets/aurora-glow-dark.png');
const GLOW_LIGHT = require('../../assets/aurora-glow-light.png');
const STRONGEST_DARK = '#3c267b';
const STRONGEST_LIGHT = '#e7e2fa';

/** How much bigger than the screen it is, so it can move without showing an edge. */
const OVERSCAN = 0.3;

/**
 * The deep purple light behind the app, drifting very slowly, and leaning
 * aside as you move between tabs.
 *
 * One picture, moved by one transform. It was three glows blended together on
 * the phone, always moving, which had the whole screen redrawn on every frame
 * and slowed every other animation over it. It also holds still behind Photos,
 * where the photos cover it, and while another screen is on top.
 */
export function Aurora() {
  const { isDark, palette, color } = useSession();
  const violet = color === DEFAULT_THEME;
  const { width, height } = useWindowDimensions();
  // Never moving by itself under the dock's blur, which would have to be done over on every frame of it.
  const dockBlur = useDockBlur();
  const still = useReducedMotion() || dockBlur;
  const drift = useSharedValue(0);
  const [onPhotos, setOnPhotos] = useState(true);
  useAnimatedReaction(
    () => tabAt.value < 0.5,
    (now, before) => {
      if (now !== before) runOnJS(setOnPhotos)(now);
    },
  );
  useFocusEffect(
    useCallback(() => {
      if (still || onPhotos) return;
      drift.value = withTiming(1, { duration: 14000, easing: Easing.inOut(Easing.sin) }, (finished) => {
        if (finished) drift.value = withRepeat(withTiming(0, { duration: 18000, easing: Easing.inOut(Easing.sin) }), -1, true);
      });
      // Left where it is, so it never jumps.
      return () => cancelAnimation(drift);
    }, [still, onPhotos, drift]),
  );
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: (0.05 - tabAt.value * 0.045 + drift.value * 0.04) * width },
      { translateY: (drift.value * 0.1 - 0.05) * height },
    ],
  }));

  return (
    <View style={[StyleSheet.absoluteFill, styles.clip, { backgroundColor: palette.surfaceBase }]} pointerEvents="none">
      <Reanimated.View
        style={[
          {
            position: 'absolute',
            left: (-OVERSCAN / 2) * width,
            top: (-OVERSCAN / 2) * height,
            width: width * (1 + OVERSCAN),
            height: height * (1 + OVERSCAN),
          },
          style,
        ]}
      >
        <Image
          source={violet ? (isDark ? DARK : LIGHT) : isDark ? GLOW_DARK : GLOW_LIGHT}
          fadeDuration={0}
          resizeMode="stretch"
          style={[styles.fill, !violet && { tintColor: tint(isDark ? STRONGEST_DARK : STRONGEST_LIGHT, color) }]}
        />
      </Reanimated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  fill: { width: '100%', height: '100%' },
});
