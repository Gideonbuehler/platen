import { useMemo } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { IconName } from '../lib/dialog';
import { useSession } from '../lib/session';
import { fontSize, spacing } from '../lib/theme';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';

export interface MenuItem {
  icon: IconName;
  label: string;
  onPress: () => void;
  destructive?: boolean;
}

/** A short list of actions in a sheet: the ⋯ menu of a screen. A choice runs once the sheet has gone. */
export function MenuSheet({ title, items, onClose }: { title?: string; items: MenuItem[]; onClose: () => void }) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  return (
    <Sheet onClosed={onClose}>
      {(close) => (
        <>
          {title ? (
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
          {items.map((item) => {
            const color = item.destructive ? palette.danger : palette.textPrimary;
            return (
              <PressableScale
                key={item.label}
                scaleTo={0.98}
                style={styles.row}
                onPress={() => close(item.onPress)}
                accessibilityRole="button"
              >
                <Ionicons name={item.icon} size={20} color={item.destructive ? palette.danger : palette.textSecondary} />
                <Text style={[styles.label, { color }]}>{item.label}</Text>
              </PressableScale>
            );
          })}
        </>
      )}
    </Sheet>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    title: {
      fontSize: fontSize.sm,
      fontWeight: '600',
      color: p.textSecondary,
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.sm,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
    },
    label: { fontSize: fontSize.md, fontWeight: '500' },
  });
