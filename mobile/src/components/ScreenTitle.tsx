import { useMemo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { parseHex } from '../lib/ambient';
import { useSession } from '../lib/session';
import { fontSize, spacing } from '../lib/theme';
import { Scrim } from './Scrim';

/** A tab's big title, at the top of its content and scrolling away with it. */
export function ScreenTitle({ title, children }: { title: string; children?: ReactNode }) {
  const { palette } = useSession();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.row, { paddingTop: insets.top + spacing.lg }]}>
      <Text style={[styles.title, { color: palette.textPrimary }]} accessibilityRole="header" numberOfLines={1}>
        {title}
      </Text>
      {children}
    </View>
  );
}

/** The heading of a part of a screen. */
export function SectionTitle({ children, right }: { children: string; right?: ReactNode }) {
  const { palette } = useSession();
  return (
    <View style={styles.sectionRow}>
      <Text style={[styles.section, { color: palette.textPrimary }]} accessibilityRole="header">
        {children}
      </Text>
      {right}
    </View>
  );
}

/** Keeps the clock and battery readable where content scrolls under them. */
export function StatusBarFade() {
  const { palette } = useSession();
  const insets = useSafeAreaInsets();
  const color = useMemo(() => {
    const rgb = parseHex(palette.surfaceBase);
    return rgb ? `${rgb.r},${rgb.g},${rgb.b}` : undefined;
  }, [palette.surfaceBase]);
  return (
    <View style={[styles.fade, { height: insets.top + 14 }]} pointerEvents="none">
      <Scrim from="top" opacity={0.85} color={color} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 48,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  title: { flex: 1, fontSize: fontSize.xxl, fontWeight: '600', letterSpacing: -1 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 28 },
  section: { fontSize: 17, fontWeight: '600', letterSpacing: -0.3 },
  fade: { position: 'absolute', top: 0, left: 0, right: 0 },
});
