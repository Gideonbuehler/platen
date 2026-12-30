import { Ionicons } from '@expo/vector-icons';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Reanimated, {
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dockCompact, tabAt } from '../lib/dock';
import { useDockBlur, useDockBlurTrial } from '../lib/dockBlur';
import { duration, easeInOut, easeOut, springy } from '../lib/motion';
import { useAnyGridSelecting } from '../lib/selectionMode';
import { useSession } from '../lib/session';
import { tint } from '../lib/tint';
import { Glass } from './Glass';

/**
 * The bottom tabs as a dock: a floating, frosted pill that draws in to its
 * icons while you scroll down, and opens out again as you scroll back up
 * (lib/dock). A light slides along it to the tab you are on.
 *
 * Android 15 draws apps edge to edge, so a bar pinned to the bottom sat under
 * the gesture handle. This one floats above it: the safe-area inset when the
 * system reports one, and never less than 24dp, which clears the handle even
 * on the versions that report 0.
 */

const BAR_HEIGHT = 52;
const BAR_HEIGHT_SMALL = 44;
const SLOT = 78;
const SLOT_SMALL = 58;
const PADDING = 4;
const LABEL_HEIGHT = 13;
const SIDE_MARGIN = 14;
const MIN_BOTTOM_CLEARANCE = 24;

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const ICONS: Record<string, { idle: IconName; active: IconName }> = {
  index: { idle: 'images-outline', active: 'images' },
  search: { idle: 'search-outline', active: 'search' },
  albums: { idle: 'albums-outline', active: 'albums' },
  'for-you': { idle: 'sparkles-outline', active: 'sparkles' },
};

function bottomOffset(insetBottom: number): number {
  return Math.max(insetBottom, MIN_BOTTOM_CLEARANCE);
}

/**
 * How far content under the tabs should extend its bottom padding so the last
 * row can scroll clear of the floating bar.
 */
export function useTabBarSpace(): number {
  const insets = useSafeAreaInsets();
  return bottomOffset(insets.bottom) + BAR_HEIGHT + 12;
}

/** Where the bar sits, from the bottom of the screen: the selection bar takes its place. */
export function useTabBarBottom(): number {
  const insets = useSafeAreaInsets();
  return bottomOffset(insets.bottom);
}

/** One tab: its icon gives a little when pressed, and its label goes as the dock draws in. */
function TabItem({
  focused,
  icon,
  label,
  color,
  small,
  slot,
  onPress,
  onLongPress,
}: {
  focused: boolean;
  icon: { idle: IconName; active: IconName };
  label: string;
  color: string;
  small: SharedValue<number>;
  slot: number;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const pressed = useSharedValue(0);
  const slotStyle = useAnimatedStyle(() => ({ width: interpolate(small.value, [0, 1], [slot, SLOT_SMALL]) }));
  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(pressed.value, [0, 1], [1, 0.88]) }],
  }));
  const labelStyle = useAnimatedStyle(() => ({
    height: Math.max(0, LABEL_HEIGHT * (1 - small.value)),
    opacity: Math.max(0, 1 - small.value * 1.6),
  }));

  return (
    <Reanimated.View style={slotStyle}>
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        onPressIn={() => {
          pressed.value = withTiming(1, { duration: 110, easing: easeOut });
        }}
        onPressOut={() => {
          pressed.value = withTiming(0, springy);
        }}
        style={styles.item}
        accessibilityRole="tab"
        accessibilityState={{ selected: focused }}
        accessibilityLabel={label}
      >
        <Reanimated.View style={iconStyle}>
          <Ionicons name={focused ? icon.active : icon.idle} size={20} color={color} />
        </Reanimated.View>
        <Reanimated.View style={[styles.labelRow, labelStyle]}>
          <Text style={[styles.label, { color }]} numberOfLines={1} maxFontSizeMultiplier={1.1}>
            {label}
          </Text>
        </Reanimated.View>
      </Pressable>
    </Reanimated.View>
  );
}

export function GlassTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const { palette, isDark, color } = useSession();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const slot = Math.min(SLOT, (width - SIDE_MARGIN * 2 - PADDING * 2) / Math.max(1, state.routes.length));

  // Fades out while photos are being selected, as the selection bar fades in
  // in its place.
  const selecting = useAnyGridSelecting();
  const away = useSharedValue(selecting ? 1 : 0);
  useEffect(() => {
    away.value = withTiming(selecting ? 1 : 0, { duration: duration.base, easing: easeInOut });
  }, [selecting, away]);
  const wrapStyle = useAnimatedStyle(() => ({
    opacity: 1 - away.value,
    transform: [{ translateY: away.value * 10 }],
  }));

  // Blurred only while the tabs are what is on screen: behind an open photo
  // it would be redrawing the screen on every frame of the photo's movement.
  const [onTop, setOnTop] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setOnTop(true);
      return () => setOnTop(false);
    }, []),
  );
  const blur = useDockBlur() && onTop;
  useDockBlurTrial(blur);

  const small = useDerivedValue(() => withTiming(dockCompact.value, springy));
  useEffect(() => {
    tabAt.value = withTiming(state.index, springy);
    // Each tab starts with the dock open, wherever the last one was scrolled to.
    dockCompact.value = 0;
  }, [state.index]);

  const barStyle = useAnimatedStyle(() => ({
    height: interpolate(small.value, [0, 1], [BAR_HEIGHT, BAR_HEIGHT_SMALL]),
  }));
  const lightStyle = useAnimatedStyle(() => {
    const across = interpolate(small.value, [0, 1], [slot, SLOT_SMALL]);
    return { width: across, transform: [{ translateX: tabAt.value * across }] };
  });
  const colors = useMemo(() => (isDark ? { on: '#ffffff', off: tint(blur && Platform.OS === 'android' ? '#efebf9' : '#bdb7cf', color) } : { on: palette.textPrimary, off: palette.textSecondary }), [palette, isDark, blur, color]);

  return (
    <Reanimated.View
      style={[styles.wrap, { bottom: bottomOffset(insets.bottom) }, wrapStyle]}
      pointerEvents={selecting ? 'none' : 'box-none'}
    >
      <View style={styles.shadow}>
        <Reanimated.View style={[styles.bar, barStyle]} accessibilityRole="tablist">
          <Glass radius={BAR_HEIGHT / 2} deep androidBlur={blur} />
          <Reanimated.View style={[styles.light, { backgroundColor: palette.selected }, lightStyle]} />

          {state.routes.map((route, index) => {
            const focused = state.index === index;
            const options = descriptors[route.key]?.options;
            const label = typeof options?.title === 'string' ? options.title : route.name;

            return (
              <TabItem
                key={route.key}
                focused={focused}
                icon={ICONS[route.name] ?? { idle: 'ellipse-outline', active: 'ellipse' }}
                label={label}
                color={focused ? colors.on : colors.off}
                small={small}
                slot={slot}
                onPress={() => {
                  const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                  if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params);
                }}
                onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
              />
            );
          })}
        </Reanimated.View>
      </View>
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  // Apart from the bar itself, which clips to its rounded corners and would clip a shadow too.
  shadow: {
    borderRadius: BAR_HEIGHT / 2,
    shadowColor: '#06020f',
    shadowOpacity: 0.42,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 12 },
  },
  bar: {
    flexDirection: 'row',
    paddingHorizontal: PADDING,
    borderRadius: BAR_HEIGHT / 2,
    overflow: 'hidden',
  },
  light: { position: 'absolute', left: PADDING, top: PADDING, bottom: PADDING, borderRadius: 999 },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  labelRow: { justifyContent: 'flex-end', overflow: 'hidden' },
  label: { fontSize: 10, lineHeight: 12, fontWeight: '500' },
});
