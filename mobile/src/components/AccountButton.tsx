import { useCallback, useEffect, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { getSettings, getStats, type BackupStats } from '../lib/backup';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { PressableScale } from './PressableScale';
import { Popover } from './Popover';

const BUTTON = 48;

type BackupState = { enabled: boolean; stats: BackupStats | null };

function initials(name: string | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0]![0]! + (parts.length > 1 ? parts[parts.length - 1]![0]! : '')).toUpperCase();
}

/**
 * The picture at the top right of Photos: your account, Backup and Settings.
 *
 * It answers "is my phone backed up?" without opening anything: a tick when
 * everything is, a ring filling up while photos are still waiting, a crossed-out
 * cloud when backup is off. Tapping it opens the details beside it.
 */
export function AccountButton() {
  const { palette, user, serverUrl } = useSession();
  const router = useRouter();
  const styles = makeStyles(palette);
  const [open, setOpen] = useState(false);
  const [backup, setBackup] = useState<BackupState | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [settings, stats] = await Promise.all([getSettings(), getStats()]);
      setBackup({ enabled: settings.enabled, stats });
    } catch {
      // The badge is a nicety; without numbers it simply shows none.
    }
  }, []);

  // On opening the app and coming back to it: a backup run may have sent photos meanwhile.
  useEffect(() => {
    void refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  const pending = backup?.stats?.pending ?? 0;
  const total = backup?.stats?.total ?? 0;
  const done = total > 0 ? Math.round(((total - pending) / total) * 100) : null;

  const badge = !backup ? null : !backup.enabled ? (
    <View style={[styles.badge, styles.badgeOff]}>
      <Ionicons name="cloud-offline" size={10} color="#fff" />
    </View>
  ) : pending === 0 ? (
    <View style={[styles.badge, styles.badgeDone]}>
      <Ionicons name="checkmark" size={10} color="#fff" />
    </View>
  ) : null;
  const waiting = !!backup?.enabled && pending > 0 && done !== null;

  const status = !backup
    ? 'Checking…'
    : !backup.enabled
      ? 'Backup is off. Photos on this phone are not being copied to your server.'
      : pending === 0
        ? 'Everything on this phone is backed up.'
        : `${pending.toLocaleString()} still to upload`;

  const go = (close: (then?: () => void) => void, path: Parameters<typeof router.push>[0]) =>
    close(() => router.push(path));

  return (
    <>
      <PressableScale
        style={styles.button}
        onPress={() => {
          setOpen(true);
          void refresh();
        }}
        hitSlop={8}
        accessibilityLabel={`Account, backup and settings. ${status}`}
      >
        <View style={styles.avatar}>
          <Text style={styles.initials}>{initials(user?.name)}</Text>
        </View>
        {waiting && <Ring size={BUTTON} progress={done / 100} color={palette.accentText} track={palette.borderDefault} />}
        {badge}
      </PressableScale>

      {open && (
        <Popover onClosed={() => setOpen(false)}>
          {(close) => (
            <View style={styles.sheet}>
              <View style={styles.who}>
                <View style={[styles.avatar, styles.avatarLarge]}>
                  <Text style={[styles.initials, styles.initialsLarge]}>{initials(user?.name)}</Text>
                </View>
                <View style={styles.whoText}>
                  <Text style={styles.name} numberOfLines={1}>
                    {user?.name ?? 'Signed in'}
                  </Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {[user?.email, serverUrl?.replace(/^https?:\/\//, '')].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              </View>

              <PressableScale style={styles.card} onPress={() => go(close, '/backup')}>
                <View style={styles.row}>
                  <Ionicons
                    name={backup && !backup.enabled ? 'cloud-offline-outline' : 'cloud-upload-outline'}
                    size={20}
                    color={palette.textSecondary}
                  />
                  <View style={styles.rowText}>
                    <Text style={styles.rowLabel}>Backup</Text>
                    <Text style={styles.sub}>{status}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={palette.textTertiary} />
                </View>
                {backup?.enabled && done !== null && (
                  <View style={styles.bar}>
                    <View style={[styles.barFill, { width: `${done}%` }]} />
                  </View>
                )}
              </PressableScale>

              <View style={styles.card}>
                <PressableScale style={styles.row} onPress={() => go(close, '/settings')}>
                  <Ionicons name="settings-outline" size={20} color={palette.textSecondary} />
                  <Text style={[styles.rowLabel, styles.rowText]}>Settings</Text>
                  <Ionicons name="chevron-forward" size={18} color={palette.textTertiary} />
                </PressableScale>
                {user?.isAdmin && (
                  <>
                    <View style={styles.divider} />
                    <PressableScale style={styles.row} onPress={() => go(close, '/server-settings')}>
                      <Ionicons name="server-outline" size={20} color={palette.textSecondary} />
                      <Text style={[styles.rowLabel, styles.rowText]}>Server settings</Text>
                      <Ionicons name="chevron-forward" size={18} color={palette.textTertiary} />
                    </PressableScale>
                  </>
                )}
              </View>
            </View>
          )}
        </Popover>
      )}
    </>
  );
}

/**
 * How far along something is, around a circle. Drawn as a run of short
 * strokes close enough to read as one line: an arc needs a drawing module.
 */
function Ring({ size, progress, color, track }: { size: number; progress: number; color: string; track: string }) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {Array.from({ length: RING_STROKES }, (_, i) => (
        <View
          key={i}
          style={{
            position: 'absolute',
            left: size / 2 - 1.75,
            top: size / 2 - 1.25,
            width: 3.5,
            height: 2.5,
            backgroundColor: i < Math.round(progress * RING_STROKES) ? color : track,
            transform: [{ rotate: `${(i * 360) / RING_STROKES}deg` }, { translateY: 1.25 - size / 2 }],
          }}
        />
      ))}
    </View>
  );
}
const RING_STROKES = 48;

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    button: { width: BUTTON, height: BUTTON, alignItems: 'center', justifyContent: 'center' },
    avatar: {
      width: 40,
      height: 40,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.selected,
    },
    initials: { fontSize: fontSize.sm, fontWeight: '600', color: p.accentText },
    avatarLarge: { width: 48, height: 48 },
    initialsLarge: { fontSize: fontSize.md },
    badge: {
      position: 'absolute',
      right: 1,
      bottom: 1,
      width: 16,
      height: 16,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: p.surfaceBase,
    },
    badgeDone: { backgroundColor: p.success },
    badgeOff: { backgroundColor: p.textTertiary },
    sheet: { padding: spacing.md, gap: spacing.md },
    who: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    whoText: { flex: 1, gap: 2 },
    name: { fontSize: fontSize.lg, fontWeight: '600', color: p.textPrimary },
    sub: { fontSize: fontSize.xs, color: p.textTertiary },
    card: {
      borderRadius: radius.lg,
      backgroundColor: p.chip,
      overflow: 'hidden',
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
    rowText: { flex: 1, gap: 2 },
    rowLabel: { fontSize: fontSize.md, color: p.textPrimary },
    divider: { height: 1, backgroundColor: p.borderSubtle, marginLeft: 40 },
    bar: {
      height: 4,
      marginHorizontal: spacing.md,
      marginBottom: spacing.md,
      borderRadius: radius.full,
      backgroundColor: p.borderDefault,
      overflow: 'hidden',
    },
    barFill: { height: '100%', borderRadius: radius.full, backgroundColor: p.accent },
  });
