import { Fragment, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { IconName } from '../lib/dialog';
import { menuGroups } from '../lib/menuGroups';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';

export interface MenuItem {
  icon: IconName;
  label: string;
  onPress: () => void;
  destructive?: boolean;
}

/**
 * A short list of actions in a sheet: the ⋯ menu of a screen. A choice runs
 * once the sheet has gone.
 *
 * Laid out like the rest of the app's surfaces: rounded cards on the sheet,
 * each choice with its icon in a tinted tile, hairlines between them, and
 * anything that deletes kept apart at the bottom in red.
 */
export function MenuSheet({ title, items, onClose }: { title?: string; items: MenuItem[]; onClose: () => void }) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const groups = menuGroups(items);

  return (
    <Sheet onClosed={onClose}>
      {(close) => (
        <View style={styles.body}>
          {title ? (
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
          {groups.map((group, groupIndex) => (
            <View key={groupIndex} style={styles.card}>
              {group.map((item, index) => {
                const color = item.destructive ? palette.danger : palette.textPrimary;
                return (
                  <Fragment key={item.label}>
                    {index > 0 && <View style={styles.separator} />}
                    <PressableScale
                      scaleTo={0.98}
                      style={styles.row}
                      onPress={() => close(item.onPress)}
                      accessibilityRole="button"
                      accessibilityLabel={item.label}
                    >
                      <View style={[styles.iconTile, item.destructive && styles.iconTileDanger]}>
                        <Ionicons name={item.icon} size={18} color={item.destructive ? palette.danger : palette.accent} />
                      </View>
                      <Text style={[styles.label, { color }]} numberOfLines={1}>
                        {item.label}
                      </Text>
                    </PressableScale>
                  </Fragment>
                );
              })}
            </View>
          ))}
        </View>
      )}
    </Sheet>
  );
}

const ICON_TILE = 32;

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    body: { paddingHorizontal: spacing.md, gap: spacing.md },
    title: {
      fontSize: fontSize.sm,
      fontWeight: '600',
      color: p.textSecondary,
      paddingHorizontal: spacing.xs,
    },
    card: {
      borderRadius: radius.lg,
      backgroundColor: p.surfaceHover,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.borderSubtle,
      overflow: 'hidden',
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      minHeight: 52,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    // Lines up with the labels, not the icons.
    separator: {
      height: StyleSheet.hairlineWidth,
      marginLeft: spacing.md + ICON_TILE + spacing.md,
      backgroundColor: p.borderDefault,
    },
    iconTile: {
      width: ICON_TILE,
      height: ICON_TILE,
      borderRadius: radius.md,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.accentMuted,
    },
    iconTileDanger: { backgroundColor: p.dangerMuted },
    label: { flex: 1, fontSize: fontSize.md, fontWeight: '500' },
  });
