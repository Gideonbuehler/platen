import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Reanimated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { springy } from '../lib/motion';
import { useSession } from '../lib/session';
import { fontSize } from '../lib/theme';
import { Glass } from './Glass';
import { PressableScale } from './PressableScale';

type IconName = keyof typeof Ionicons.glyphMap;

const BUTTON = 48;

/** A round button of glass, over a photo or whatever else is behind it. */
export function GlassButton({
  icon,
  label,
  onPress,
  overPhoto = false,
  style,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  overPhoto?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { palette, darkPalette } = useSession();
  return (
    <PressableScale
      scaleTo={0.92}
      onPress={onPress}
      hitSlop={6}
      style={[styles.button, style]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Glass radius={BUTTON / 2} overPhoto={overPhoto} />
      <Ionicons name={icon} size={22} color={overPhoto ? darkPalette.textPrimary : palette.textPrimary} />
    </PressableScale>
  );
}

/** Glass with something in it: pills, strips, bars. */
export function GlassBox({
  radius,
  overPhoto,
  style,
  children,
}: {
  radius: number;
  overPhoto?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  return (
    <View style={[{ borderRadius: radius, overflow: 'hidden' }, style]}>
      <Glass radius={radius} overPhoto={overPhoto} />
      {children}
    </View>
  );
}

/** One of a few views of the same thing, with a light that slides to the one showing. */
export function GlassSegments<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { key: T; label: string; icon: IconName }[];
  value: T;
  onChange: (key: T) => void;
}) {
  const { palette } = useSession();
  const [width, setWidth] = useState(0);
  const index = Math.max(0, options.findIndex((option) => option.key === value));
  const at = useSharedValue(index);
  useEffect(() => {
    at.value = withTiming(index, springy);
  }, [index, at]);
  const slot = Math.max(0, width - SEGMENT_PADDING * 2) / options.length;
  const lightStyle = useAnimatedStyle(() => ({ width: slot, transform: [{ translateX: at.value * slot }] }));

  return (
    <View
      style={styles.segments}
      accessibilityRole="tablist"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <Glass radius={SEGMENT_HEIGHT / 2} />
      <Reanimated.View style={[styles.segmentLight, { backgroundColor: palette.selected }, lightStyle]} />
      {options.map((option) => {
        const color = option.key === value ? palette.textPrimary : palette.textSecondary;
        return (
          <PressableScale
            key={option.key}
            style={styles.segment}
            onPress={() => onChange(option.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: option.key === value }}
          >
            <Ionicons name={option.icon} size={17} color={color} />
            <Text style={[styles.segmentText, { color }]}>{option.label}</Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

const SEGMENT_HEIGHT = 46;
const SEGMENT_PADDING = 4;

const styles = StyleSheet.create({
  button: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: BUTTON / 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  segments: {
    flexDirection: 'row',
    height: SEGMENT_HEIGHT,
    padding: SEGMENT_PADDING,
    borderRadius: SEGMENT_HEIGHT / 2,
    overflow: 'hidden',
  },
  segmentLight: {
    position: 'absolute',
    left: SEGMENT_PADDING,
    top: SEGMENT_PADDING,
    bottom: SEGMENT_PADDING,
    borderRadius: SEGMENT_HEIGHT / 2,
  },
  segment: { flex: 1, flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center' },
  segmentText: { fontSize: fontSize.sm + 1, fontWeight: '600' },
});
