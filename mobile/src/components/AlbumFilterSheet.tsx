import { Fragment, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ALBUM_FILTERS, toggleKind, type AlbumKind } from '../lib/albumOrder';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';

/** Which albums to show, with checkmarks. It stays up, as several can be chosen. */
export function AlbumFilterSheet({
  kinds,
  onChange,
  onClose,
}: {
  kinds: readonly AlbumKind[];
  onChange: (kinds: AlbumKind[]) => void;
  onClose: () => void;
}) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  return (
    <Sheet onClosed={onClose}>
      {() => (
        <View style={styles.body}>
          <Text style={styles.title}>Show albums</Text>
          <View style={styles.card}>
            {ALBUM_FILTERS.map(({ key, label }, index) => {
              const on = key === 'all' ? kinds.length === 0 : kinds.includes(key);
              return (
                <Fragment key={key}>
                  {index > 0 && <View style={styles.separator} />}
                  <PressableScale
                    scaleTo={0.98}
                    style={styles.row}
                    onPress={() => onChange(toggleKind(kinds, key))}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={label}
                  >
                    <Text style={styles.label}>{label}</Text>
                    {on && <Ionicons name="checkmark" size={20} color={palette.accentText} />}
                  </PressableScale>
                </Fragment>
              );
            })}
          </View>
        </View>
      )}
    </Sheet>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    body: { paddingHorizontal: spacing.md, gap: spacing.md },
    title: { fontSize: fontSize.sm, fontWeight: '600', color: p.textSecondary, paddingHorizontal: spacing.xs },
    card: {
      borderRadius: radius.lg,
      backgroundColor: p.chip,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.borderSubtle,
      overflow: 'hidden',
    },
    separator: { height: StyleSheet.hairlineWidth, marginLeft: spacing.md, backgroundColor: p.borderDefault },
    row: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: spacing.md },
    label: { flex: 1, fontSize: fontSize.md, fontWeight: '500', color: p.textPrimary },
  });
