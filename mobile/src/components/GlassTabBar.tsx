import { Ionicons } from '@expo/vector-icons';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { BlurView } from 'expo-blur';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '../lib/session';
import { fontSize } from '../lib/theme';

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

const BAR_HEIGHT = 64;
const SIDE_MARGIN = 16;
const MIN_BOTTOM_CLEARANCE = 24;
const GAP_ABOVE_SYSTEM = 8;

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

export function GlassTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const { palette, isDark } = useSession();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(palette, isDark);

  return (
    <View style={[styles.wrap, { bottom: bottomOffset(insets.bottom) }]} pointerEvents="box-none">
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
            <Pressable
              key={route.key}
              onPress={onPress}
              onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
              style={styles.item}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={label}
            >
              <View style={[styles.iconPill, focused && styles.iconPillActive]}>
                <Ionicons name={focused ? icon.active : icon.idle} size={22} color={color} />
              </View>
              <Text style={[styles.label, { color }]} numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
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
      gap: 2,
      height: BAR_HEIGHT,
    },
    iconPill: {
      paddingHorizontal: 14,
      paddingVertical: 3,
      borderRadius: 999,
    },
    iconPillActive: {
      backgroundColor: p.accentMuted,
    },
    label: {
      fontSize: fontSize.xs,
      fontWeight: '600',
    },
  });
