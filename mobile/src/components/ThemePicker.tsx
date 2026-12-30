import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { showToast } from '../lib/dialog';
import { useSession, type ThemeMode } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { customHue, THEME_COLORS, tint } from '../lib/tint';

const MODES: { key: ThemeMode; label: string }[] = [
  { key: 'dark', label: 'Dark' },
  { key: 'light', label: 'Light' },
  { key: 'system', label: 'Phone’s' },
];
/** What the swatches show: the accent white text goes on. */
const SWATCH = '#6a4fd8';
/** Colours of one's own go round in steps this far apart: a finger is no finer. */
const HUE_STEP = 5;
const HUES = Array.from({ length: 360 / HUE_STEP }, (_, i) => i * HUE_STEP);

/** Light or dark, for this phone; and the app's colour, kept with the account. */
export function ThemePicker() {
  const { palette, mode, setMode, color, setColor } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const hue = customHue(color);
  // While a finger is on the bar only the bar follows; the app changes when it lifts.
  const [dragged, setDragged] = useState<number | null>(null);
  const width = useRef(1);

  const choose = (theme: string) => {
    setColor(theme).catch(() =>
      showToast('Could not save your color. It is only changed on this phone.', { tone: 'error' }),
    );
  };
  const hueAt = (x: number) => HUES[Math.max(0, Math.min(HUES.length - 1, Math.floor((x / width.current) * HUES.length)))]!;
  const shown = dragged ?? hue ?? 0;

  return (
    <View style={styles.card}>
      <Text style={styles.label}>Appearance</Text>
      <View style={styles.modes} accessibilityRole="radiogroup">
        {MODES.map(({ key, label }) => (
          <Pressable
            key={key}
            style={[styles.mode, key === mode && styles.modeActive]}
            onPress={() => setMode(key)}
            accessibilityRole="radio"
            accessibilityState={{ selected: key === mode }}
            accessibilityLabel={key === 'system' ? 'Same as the phone' : label}
          >
            <Text style={[styles.modeText, key === mode && styles.modeTextActive]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={[styles.label, styles.second]}>Color</Text>
      <View style={styles.swatches} accessibilityRole="radiogroup">
        {[...THEME_COLORS, { key: 'custom', label: 'Custom' }].map(({ key, label }) => {
          const custom = key === 'custom';
          const on = custom ? hue !== null : color === key;
          return (
            <Pressable
              key={key}
              style={styles.swatch}
              onPress={() => {
                if (!on) choose(custom ? 'hue-230' : key);
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={label}
            >
              <View style={[styles.ring, on && styles.ringOn]}>
                <View style={[styles.dot, { backgroundColor: custom && !on ? palette.chip : tint(SWATCH, custom ? color : key) }]}>
                  {on ? (
                    <Ionicons name="checkmark" size={18} color="#fff" />
                  ) : custom ? (
                    <Ionicons name="color-palette-outline" size={18} color={palette.textSecondary} />
                  ) : null}
                </View>
              </View>
              <Text style={styles.swatchText}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      {hue !== null && (
        <View
          style={styles.bar}
          onLayout={(event) => {
            width.current = event.nativeEvent.layout.width;
          }}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          // Keeps the finger: the page does not scroll from under it.
          onResponderTerminationRequest={() => false}
          onResponderGrant={(event) => setDragged(hueAt(event.nativeEvent.locationX))}
          onResponderMove={(event) => setDragged(hueAt(event.nativeEvent.locationX))}
          onResponderRelease={() => {
            if (dragged !== null) choose(`hue-${dragged}`);
            setDragged(null);
          }}
          onResponderTerminate={() => setDragged(null)}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Custom color"
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={({ nativeEvent }) =>
            choose(`hue-${(shown + (nativeEvent.actionName === 'increment' ? 15 : 345)) % 360}`)
          }
        >
          <View style={styles.hues} pointerEvents="none">
            {HUES.map((at) => (
              <View key={at} style={[styles.hue, { backgroundColor: tint(SWATCH, `hue-${at}`) }]} />
            ))}
          </View>
          <View
            pointerEvents="none"
            style={[styles.thumb, { left: `${(shown / 360) * 100}%`, backgroundColor: tint(SWATCH, `hue-${shown}`) }]}
          />
        </View>
      )}
      <Text style={styles.note}>Your color follows you to Platen on the web. Light or dark is for this phone.</Text>
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    card: {
      padding: spacing.lg,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
      borderWidth: 1,
      borderColor: p.borderSubtle,
      gap: spacing.sm,
    },
    label: {
      marginBottom: spacing.xs,
      fontSize: fontSize.xs,
      fontWeight: '600',
      letterSpacing: 0.6,
      textTransform: 'uppercase',
      color: p.textTertiary,
    },
    second: { marginTop: spacing.sm },
    modes: { flexDirection: 'row', gap: spacing.xs },
    mode: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: spacing.sm,
      borderRadius: radius.md,
      backgroundColor: p.surfaceHover,
    },
    modeActive: { backgroundColor: p.accent },
    modeText: { fontSize: fontSize.md, fontWeight: '600', color: p.textSecondary },
    modeTextActive: { color: p.accentContrast },
    swatches: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.md },
    swatch: { width: '20%', alignItems: 'center', gap: 4 },
    ring: { padding: 3, borderRadius: radius.full, borderWidth: 2, borderColor: 'transparent' },
    ringOn: { borderColor: p.textPrimary },
    dot: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
    swatchText: { fontSize: fontSize.xs, color: p.textSecondary },
    bar: { height: 44, justifyContent: 'center', marginHorizontal: spacing.md },
    hues: { height: 16, borderRadius: 8, overflow: 'hidden', flexDirection: 'row' },
    hue: { flex: 1 },
    thumb: {
      position: 'absolute',
      width: 28,
      height: 28,
      marginLeft: -14,
      borderRadius: 14,
      borderWidth: 3,
      borderColor: '#fff',
    },
    note: { fontSize: fontSize.xs, color: p.textSecondary, lineHeight: 17 },
  });
