import { useEffect, useState } from 'react';
import { AppState, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { api } from '../src/lib/api';
import { setAmbientViewer, useAmbientViewer } from '../src/lib/ambientSetting';
import { unregisterBackgroundBackup } from '../src/lib/backgroundTask';
import { setDockBlur, useDockBlur } from '../src/lib/dockBlur';
import { COLUMN_CHOICES } from '../src/lib/gridColumns';
import { setGridColumns, useGridColumns } from '../src/lib/gridSize';
import { ThemePicker } from '../src/components/ThemePicker';
import { useSession } from '../src/lib/session';
import { setStacking, useStacking } from '../src/lib/stacking';
import { fontSize, radius, spacing } from '../src/lib/theme';
import { showAlert, showError } from '../src/lib/dialog';
import { canSkipTrashPrompt, openTrashPromptSettings, trashPromptSkipped } from '../src/lib/nativeMedia';

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, index);
  return `${value < 10 && index > 0 ? value.toFixed(1) : Math.round(value)} ${units[index]}`;
}

export default function SettingsScreen() {
  const { palette, user, serverUrl, signOut } = useSession();
  const router = useRouter();
  const styles = makeStyles(palette);
  const columns = useGridColumns();
  const stacking = useStacking();
  const ambientViewer = useAmbientViewer();
  const dockBlur = useDockBlur();

  const [stats, setStats] = useState<{ assets: number; usageBytes: number } | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  // Android's own "Allow Platen to move this photo to trash?" dialog. Read
  // again on coming back, since the switch is in Android's settings.
  const [trashPromptOff, setTrashPromptOff] = useState(trashPromptSkipped);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setTrashPromptOff(trashPromptSkipped());
    });
    return () => subscription.remove();
  }, []);

  /**
   * Updates normally arrive by themselves: the app checks when it opens and
   * switches to a new version the next time it starts. This is for "now".
   */
  const checkForUpdate = async () => {
    if (!Updates.isEnabled) {
      showAlert('Updates are off', 'Development builds load code from your computer instead.');
      return;
    }
    setCheckingUpdate(true);
    try {
      const check = await Updates.checkForUpdateAsync();
      if (!check.isAvailable) {
        showAlert('Up to date', 'You have the latest version of Platen.');
        return;
      }
      await Updates.fetchUpdateAsync();
      showAlert('Update ready', 'Restart Platen to use the new version.', [
        { text: 'Later', style: 'cancel' },
        { text: 'Restart now', onPress: () => void Updates.reloadAsync() },
      ]);
    } catch (err) {
      showError('Could not check for updates', err);
    } finally {
      setCheckingUpdate(false);
    }
  };

  useEffect(() => {
    void (async () => {
      try {
        const result = await api.me();
        setStats({ assets: 0, usageBytes: result.usageBytes });
      } catch {
        // Offline — the account section simply shows less.
      }
    })();
  }, []);

  const confirmSignOut = () => {
    showAlert(
      'Sign out?',
      'Automatic backup stops until you sign in again. Photos already on the server are unaffected.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign out',
          style: 'destructive',
          onPress: async () => {
            await unregisterBackgroundBackup().catch(() => {});
            await signOut();
            router.replace('/login');
          },
        },
      ],
    );
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.sectionLabel}>Account</Text>

        <View style={styles.row}>
          <Text style={styles.rowLabel}>Name</Text>
          <Text style={styles.rowValue}>{user?.name ?? '—'}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Email</Text>
          <Text style={styles.rowValue}>{user?.email ?? '—'}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Server</Text>
          <Text style={styles.rowValue} numberOfLines={1}>
            {serverUrl?.replace(/^https?:\/\//, '') ?? '—'}
          </Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Storage used</Text>
          <Text style={styles.rowValue}>
            {stats ? formatBytes(stats.usageBytes) : '—'}
            {user?.quotaBytes ? ` of ${formatBytes(user.quotaBytes)}` : ''}
          </Text>
        </View>
      </View>

      <ThemePicker />

      <View style={styles.card}>
        <Text style={styles.sectionLabel}>Photos per row</Text>
        <View style={styles.segments} accessibilityRole="radiogroup">
          {COLUMN_CHOICES.map((choice) => (
            <Pressable
              key={choice}
              style={[styles.segment, choice === columns && styles.segmentActive]}
              onPress={() => setGridColumns(choice)}
              accessibilityRole="radio"
              accessibilityState={{ selected: choice === columns }}
              accessibilityLabel={`${choice} photos per row`}
            >
              <Text style={[styles.segmentText, choice === columns && styles.segmentTextActive]}>
                {choice}
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.linkSubtitle}>You can also pinch any photo grid to resize it.</Text>
      </View>

      <View style={styles.card}>
        <View style={styles.switchRow}>
          <View style={styles.switchText}>
            <Text style={styles.linkTitle}>Stack lookalikes</Text>
            <Text style={styles.linkSubtitle}>
              Bursts and retakes show in Photos as one photo, the best of them, with a count. Open it to see the rest.
            </Text>
          </View>
          <Switch
            value={stacking}
            onValueChange={setStacking}
            trackColor={{ true: palette.accent, false: palette.surfaceHover }}
            accessibilityLabel="Stack lookalikes"
          />
        </View>
      </View>

      <View style={styles.card}>
        <View style={styles.switchRow}>
          <View style={styles.switchText}>
            <Text style={styles.linkTitle}>Photo colour in the viewer</Text>
            <Text style={styles.linkSubtitle}>
              The edges of the screen and the controls take on a faint tint of the photo you’re looking at. Off keeps
              the viewer plain black.
            </Text>
          </View>
          <Switch
            value={ambientViewer}
            onValueChange={setAmbientViewer}
            trackColor={{ true: palette.accent, false: palette.surfaceHover }}
            accessibilityLabel="Photo colour in the viewer"
          />
        </View>
      </View>

      {Platform.OS === 'android' && (
        <View style={styles.card}>
          <View style={styles.switchRow}>
            <View style={styles.switchText}>
              <Text style={styles.linkTitle}>Blur behind the bottom bar</Text>
              <Text style={styles.linkSubtitle}>
                Photos passing under the bar go soft, like frosted glass. Turn it off if scrolling feels less smooth.
              </Text>
            </View>
            <Switch
              value={dockBlur}
              onValueChange={setDockBlur}
              trackColor={{ true: palette.accent, false: palette.surfaceHover }}
              accessibilityLabel="Blur behind the bottom bar"
            />
          </View>
        </View>
      )}

      <Pressable style={styles.card} onPress={() => router.push('/backup')}>
        <Text style={styles.linkTitle}>Backup settings</Text>
        <Text style={styles.linkSubtitle}>
          Automatic upload, Wi-Fi only, charging only, videos, and troubleshooting.
        </Text>
      </Pressable>

      {canSkipTrashPrompt() && (
        <Pressable style={styles.card} onPress={() => openTrashPromptSettings()}>
          <Text style={styles.linkTitle}>
            {trashPromptOff ? 'Deleting without Android asking' : 'Stop Android asking before each delete'}
          </Text>
          <Text style={styles.linkSubtitle}>
            {trashPromptOff
              ? 'On. Photos you delete go straight to the phone’s trash, where they stay for 30 days. Tap to change.'
              : 'Android double-checks every delete from the phone. Turn on “Allow media management” for Platen to stop it.'}
          </Text>
        </Pressable>
      )}

      {user?.isAdmin && (
        <Pressable style={styles.card} onPress={() => router.push('/server-settings')}>
          <Text style={styles.linkTitle}>Server settings</Text>
          <Text style={styles.linkSubtitle}>
            Search, face grouping, sign-ups, trash, upload limits, jobs and cache.
          </Text>
        </Pressable>
      )}

      <View style={styles.card}>
        <Text style={styles.sectionLabel}>App</Text>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Version</Text>
          <Text style={styles.rowValue}>
            {Constants.expoConfig?.version ?? '—'}
            {Updates.createdAt && !Updates.isEmbeddedLaunch
              ? ` · updated ${Updates.createdAt.toLocaleDateString()}`
              : ''}
          </Text>
        </View>
        <Pressable onPress={() => void checkForUpdate()} disabled={checkingUpdate}>
          <Text style={styles.linkTitle}>{checkingUpdate ? 'Checking…' : 'Check for updates'}</Text>
        </Pressable>
        <Text style={styles.linkSubtitle}>
          New versions download by themselves and apply the next time Platen starts.
        </Text>
      </View>

      <Pressable style={[styles.card, styles.danger]} onPress={confirmSignOut}>
        <Text style={styles.dangerText}>Sign out</Text>
      </Pressable>

      <Text style={styles.footnote}>
        Platen · your photos stay on your own server.
      </Text>
    </ScrollView>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
    card: {
      padding: spacing.lg,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
      borderWidth: 1,
      borderColor: p.borderSubtle,
      gap: spacing.sm,
    },
    sectionLabel: {
      marginBottom: spacing.xs,
      fontSize: fontSize.xs,
      fontWeight: '600',
      letterSpacing: 0.6,
      textTransform: 'uppercase',
      color: p.textTertiary,
    },
    row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
    switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    switchText: { flex: 1, gap: 2 },
    rowLabel: { fontSize: fontSize.sm, color: p.textSecondary },
    rowValue: { flexShrink: 1, fontSize: fontSize.sm, color: p.textPrimary, textAlign: 'right' },
    linkTitle: { fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary },
    linkSubtitle: { fontSize: fontSize.xs, color: p.textSecondary, lineHeight: 17 },
    segments: { flexDirection: 'row', gap: spacing.xs },
    segment: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: spacing.sm,
      borderRadius: radius.md,
      backgroundColor: p.surfaceHover,
    },
    segmentActive: { backgroundColor: p.accent },
    segmentText: { fontSize: fontSize.md, fontWeight: '600', color: p.textSecondary },
    segmentTextActive: { color: p.accentContrast },
    danger: { alignItems: 'center', backgroundColor: p.dangerMuted, borderColor: 'transparent' },
    dangerText: { fontSize: fontSize.md, fontWeight: '600', color: p.danger },
    footnote: { textAlign: 'center', fontSize: fontSize.xs, color: p.textTertiary },
  });
