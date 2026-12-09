import { useMemo, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Reanimated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
  type EntryExitAnimationFunction,
} from 'react-native-reanimated';
import { duration, easeOut } from '../lib/motion';
import { radius, type Palette } from '../lib/theme';

const AnimatedPressable = Reanimated.createAnimatedComponent(Pressable);

/**
 * An album as a little stack of prints: its cover on top, the edges of one or
 * two more peeking out behind (as many as it has photos to make them). Pressed,
 * the prints behind fan out a touch, as a stack does when you pick it up, and
 * settle back on release.
 *
 * `enterDelay` rises the tile into place when the list first shows, a beat
 * after the one before it. Reduce motion leaves both out.
 */
export function PrintStackTile({
  width,
  prints,
  cover,
  children,
  onPress,
  enterDelay,
  palette,
  accessibilityLabel,
  coverStyle,
}: {
  width: number;
  /** Prints behind the cover: 0, 1 or 2. */
  prints: number;
  /** What goes on the top print (the cover photo, a badge). */
  cover: ReactNode;
  /** Under the stack: the name, the count. */
  children?: ReactNode;
  onPress: () => void;
  /** Milliseconds to wait before rising in, or null not to. */
  enterDelay?: number | null;
  palette: Palette;
  accessibilityLabel?: string;
  coverStyle?: StyleProp<ViewStyle>;
}) {
  const reduceMotion = useReducedMotion();
  const pressed = useSharedValue(0);

  const entering = useMemo<EntryExitAnimationFunction | undefined>(() => {
    if (enterDelay === null || enterDelay === undefined || reduceMotion) return undefined;
    const delay = enterDelay;
    return () => {
      'worklet';
      const timing = { duration: duration.slow, easing: easeOut };
      return {
        initialValues: { opacity: 0, transform: [{ translateY: 10 }] },
        animations: {
          opacity: withDelay(delay, withTiming(1, timing)),
          transform: [{ translateY: withDelay(delay, withTiming(0, timing)) }],
        },
      };
    };
  }, [enterDelay, reduceMotion]);

  const fan = (atRest: number, fanned: number) => {
    'worklet';
    return interpolate(pressed.value, [0, 1], [atRest, fanned]);
  };

  const near = useAnimatedStyle(() => ({
    transform: [
      { translateX: fan(0, -5) },
      { translateY: fan(-3, -6) },
      { rotate: `${fan(-3, -7)}deg` },
    ],
  }));
  const far = useAnimatedStyle(() => ({
    transform: [
      { translateX: fan(0, 6) },
      { translateY: fan(-5, -9) },
      { rotate: `${fan(2.5, 6.5)}deg` },
    ],
  }));
  const top = useAnimatedStyle(() => ({
    transform: [{ scale: fan(1, 0.975) }],
  }));

  const print = {
    position: 'absolute' as const,
    width,
    height: width,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: palette.borderDefault,
  };

  return (
    <AnimatedPressable
      entering={entering}
      style={{ width }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onPressIn={() => {
        if (!reduceMotion) pressed.value = withTiming(1, { duration: duration.quick, easing: easeOut });
      }}
      onPressOut={() => {
        pressed.value = withTiming(0, { duration: duration.base, easing: easeOut });
      }}
    >
      <View style={{ width, height: width }}>
        {prints >= 2 && <Reanimated.View style={[print, { backgroundColor: palette.surfaceHover }, far]} />}
        {prints >= 1 && <Reanimated.View style={[print, { backgroundColor: palette.surfaceOverlay }, near]} />}
        <Reanimated.View style={[{ width, height: width }, coverStyle, top]}>{cover}</Reanimated.View>
      </View>
      {children}
    </AnimatedPressable>
  );
}
