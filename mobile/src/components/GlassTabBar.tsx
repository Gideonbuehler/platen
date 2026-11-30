import { Ionicons } from '@expo/vector-icons';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { BlurView } from 'expo-blur';
import { useEffect } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Reanimated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAnyGridSelecting } from '../lib/selectionMode';
import { useSession } from '../lib/session';

/**
 * The bottom tabs as a floating, frosted pill.
 *
 * iOS gets a real blur. Android gets the frosted look from a deeper tint and
 * a light edge instead: Expo's Android blur (dimezisBlurView) is still
 * experimental, works by capturing the whole window, and arrived in the same
 * build as a white screen on leaving the photo viewer.
 *
 * Android 15 draws apps edge to edge, so a bar pinned to the bottom sat under
 * the gesture handle. This one floats above it: the safe-area inset when the
 * system reports one, and never less than 24dp, which clears the handle even
 * on the versions that report 0.
 */

const BAR_HEIGHT = 54;
const SIDE_MARGIN = 20;
const MIN_BOTTOM_CLEARANCE = 24;
const GAP_ABOVE_SYSTEM = 6;

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const ICONS: Record<string, { idle: IconName; active: IconName }> = {
  index: { idle: 'images-outline', active: 'images' },
  search: { idle: 'search-outline', active: 'search' },
  albums: { idle: 'albums-outline', active: 'albums' },
  library: { idle: 'person-outline', active: 'person' },
};

function bottomOffset(insetBottom: number): number {
  return Math.max(insetBottom, MIN_BOTTOM_CLEARANCE) + GAP_ABOVE_SYSTEM;
}

/**
 * How far content under the tabs should extend its bottom padding so the last
 * row can scroll clear of the floating bar.
 */
export function useTabBarSpace(): number {
  const insets = useSafeAreaInsets();
  return bottomOffset(insets.bottom) + BAR_HEIGHT + 8;
}

/** Where the bar sits, from the bottom of the screen: the selection bar takes its place. */
export function useTabBarBottom(): number {
  const insets = useSafeAreaInsets();
  return bottomOffset(insets.bottom);
}

const SPRING = { damping: 18, stiffness: 260, mass: 0.7 };

/** One tab. The active one's pill grows in behind its icon, and the icon gives a little when pressed. */
function TabItem({
  focused,
  icon,
  label,
  color,
  onPress,
  onLongPress,
  styles,
}: {
  focused: boolean;
  icon: { idle: IconName; active: IconName };
  label: string;
  color: string;
  onPress: () => void;
  onLongPress: () => void;
  styles: ReturnType<typeof makeStyles>;
}) {
  const active = useSharedValue(focused ? 1 : 0);
  const pressed = useSharedValue(0);
  useEffect(() => {
    active.value = withSpring(focused ? 1 : 0, SPRING);
  }, [focused, active]);

  const pillStyle = useAnimatedStyle(() => ({
    opacity: active.value,
    transform: [{ scaleX: interpolate(active.value, [0, 1], [0.5, 1]) }],
  }));
  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(pressed.value, [0, 1], [1, 0.86]) }],
  }));

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={() => {
        pressed.value = withTiming(1, { duration: 80 });
      }}
      onPressOut={() => {
        pressed.value = withSpring(0, SPRING);
      }}
      style={styles.item}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={label}
    >
      <Reanimated.View style={[styles.iconPill, iconStyle]}>
        <Reanimated.View style={[StyleSheet.absoluteFill, styles.iconPillActive, pillStyle]} />
        <Ionicons name={focused ? icon.active : icon.idle} size={20} color={color} />
      </Reanimated.View>
      <Text style={[styles.label, { color }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function GlassTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const { palette, isDark } = useSession();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(palette, isDark);

  // Slides away while photos are being selected; the selection bar takes its place.
  const selecting = useAnyGridSelecting();
  const away = useSharedValue(selecting ? 1 : 0);
  useEffect(() => {
    away.value = selecting
      ? withTiming(1, { duration: 220, easing: Easing.in(Easing.cubic) })
      : withSpring(0, SPRING);
  }, [selecting, away]);
  const hide = bottomOffset(insets.bottom) + BAR_HEIGHT + 24;
  const wrapStyle = useAnimatedStyle(() => ({
    opacity: 1 - away.value * 0.6,
    transform: [{ translateY: away.value * hide }],
  }));

  return (
    <Reanimated.View
      style={[styles.wrap, { bottom: bottomOffset(insets.bottom) }, wrapStyle]}
      pointerEvents={selecting ? 'none' : 'box-none'}
    >
      <View style={styles.bar}>
        {Platform.OS === 'ios' ? (
          <BlurView style={StyleSheet.absoluteFill} intensity={isDark ? 50 : 60} tint={isDark ? 'dark' : 'light'} />
        ) : (
          // A soft sheen across the top edge stands in for the blur's glow.
          <View style={[StyleSheet.absoluteFill, styles.sheen]} />
        )}
        {/* A tint over the blur: what makes it read as glass rather than fog,
            and what keeps labels legible over a bright photo. */}
        <View style={[StyleSheet.absoluteFill, styles.tint]} />

        {state.routes.map((route, index) => {
          const focused = state.index === index;
          const options = descriptors[route.key]?.options;
          const label = typeof options?.title === 'string' ? options.title : route.name;
          const icon = ICONS[route.name] ?? { idle: 'ellipse-outline', active: 'ellipse' };
          const color = focused ? palette.accent : palette.textSecondary;

          const onPress = () => {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params);
          };

          return (
            <TabItem
              key={route.key}
              focused={focused}
              icon={icon}
              label={label}
              color={color}
              onPress={onPress}
              onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
              styles={styles}
            />
          );
        })}
      </View>
    </Reanimated.View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette'], isDark: boolean) =>
  StyleSheet.create({
    wrap: {
      position: 'absolute',
      left: SIDE_MARGIN,
      right: SIDE_MARGIN,
    },
    bar: {
      height: BAR_HEIGHT,
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: BAR_HEIGHT / 2,
      overflow: 'hidden',
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)',
      // The shadow lifts it off the photos; elevation is Android's version.
      shadowColor: '#000',
      shadowOpacity: isDark ? 0.45 : 0.18,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
      elevation: 12,
    },
    tint: {
      backgroundColor:
        Platform.OS === 'ios'
          ? isDark
            ? 'rgba(20,20,24,0.55)'
            : 'rgba(255,255,255,0.6)'
          : isDark
            ? 'rgba(24,24,30,0.86)'
            : 'rgba(250,250,248,0.9)',
    },
    sheen: {
      borderTopWidth: 1,
      borderTopColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.9)',
      borderRadius: BAR_HEIGHT / 2,
    },
    item: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 1,
      height: BAR_HEIGHT,
    },
    iconPill: {
      paddingHorizontal: 12,
      paddingVertical: 2,
      borderRadius: 999,
    },
    iconPillActive: {
      backgroundColor: p.accentMuted,
      borderRadius: 999,
    },
    label: {
      fontSize: 10,
      fontWeight: '600',
    },
  });
