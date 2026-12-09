import * as Battery from 'expo-battery';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import {
  ensurePermission,
  getBlockedReason,
  getLastBackgroundRun,
  getRunLog,
  getSeenDevice,
  getSettings,
  getStats,
  resetLedger,
  runBackup,
  setSettings,
  syncLedgerFromServer,
  type BackupProgress,
  type BackupSettings,
  type BackupStats,
} from '../src/lib/backup';
import {
  getBackgroundStatus,
  isBackgroundBackupRegistered,
  registerBackgroundBackup,
} from '../src/lib/backgroundTask';
import {
  describeDevice,
  describeRun,
  triggerLabel,
  type RunLogEntry,
  type SeenDevice,
} from '../src/lib/backupLog';
import {
  getMirrorStatus,
  resumeStoppedMirrors,
  setMirroring,
  syncPhoneAlbums,
} from '../src/lib/albumMirror';
import { timeAgo } from '../src/lib/timeAgo';
import { findFreeable, freeUp } from '../src/lib/freeUpSpace';
import { Ionicons } from '@expo/vector-icons';
import { LiquidOrb } from '../src/components/LiquidOrb';
import { phoneHasTrash } from '../src/lib/nativeMedia';
import { useSession } from '../src/lib/session';
import { formatBytes } from '../src/widgets/pick';
import { refreshWidgets } from '../src/widgets/update';
import { fontSize, radius, spacing } from '../src/lib/theme';
import { showAlert, showError, showToast } from '../src/lib/dialog';

function itemCount(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? 'item' : 'items'}`;
}

export default function BackupScreen() {
  const { palette } = useSession();
  const styles = makeStyles(palette);

  const [settings, setLocalSettings] = useState<BackupSettings | null>(null);
  const [stats, setStats] = useState<BackupStats | null>(null);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [backgroundNote, setBackgroundNote] = useState<string | null>(null);
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  const [runLog, setRunLog] = useState<RunLogEntry[]>([]);
  const [scheduled, setScheduled] = useState<boolean | null>(null);
  const [lastBackground, setLastBackground] = useState<RunLogEntry | null>(null);
  const [device, setDevice] = useState<SeenDevice | null>(null);
  const [mirror, setMirror] = useState<Awaited<ReturnType<typeof getMirrorStatus>> | null>(null);
  const cancelRef = useRef({ cancelled: false });

  const refresh = useCallback(async () => {
    const [nextSettings, nextStats, background, log, lastBg, registered, seen, mirrorStatus] = await Promise.all([
      getSettings(),
      getStats(),
      getBackgroundStatus(),
      getRunLog(),
      getLastBackgroundRun(),
      isBackgroundBackupRegistered(),
      getSeenDevice().catch(() => null),
      getMirrorStatus().catch(() => null),
    ]);
    setLocalSettings(nextSettings);
    setStats(nextStats);
    setBackgroundNote(background.available ? null : background.reason);
    setRunLog(log);
    setLastBackground(lastBg);
    setScheduled(registered);
    setDevice(seen);
    setMirror(mirrorStatus);
    setWaitingFor(await getBlockedReason(nextSettings).catch(() => null));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // "Waiting for the phone to be plugged in" goes away as the plug goes in.
  useEffect(() => {
    const subscription = Battery.addBatteryStateListener(() => {
      void getBlockedReason()
        .then(setWaitingFor)
        .catch(() => {});
    });
    return () => subscription.remove();
  }, []);

  const toggleEnabled = async (enabled: boolean) => {
    if (enabled && !(await ensurePermission())) {
      showAlert(
        'Photo access needed',
        'Platen needs access to your photo library to back it up. Enable it in system settings.',
      );
      return;
    }

    await setSettings({ enabled });
    setLocalSettings((prev) => (prev ? { ...prev, enabled } : prev));

    if (enabled) {
      await registerBackgroundBackup().catch(() => {});
      // First enable on an existing account: learn what the server already has
      // so we do not re-upload a library it already holds.
      await syncLedgerFromServer().catch(() => 0);
      await refresh();
    }
    // Turning backup off leaves the background task registered: it also
    // keeps shared albums current, and skips backing up while it is off.
  };

  const updateRule = async (patch: Partial<BackupSettings>) => {
    await setSettings(patch);
    setLocalSettings((prev) => (prev ? { ...prev, ...patch } : prev));
    await refresh();
  };

  const [freeing, setFreeing] = useState(false);
  const startFreeUp = async () => {
    if (!(await ensurePermission())) return;
    setFreeing(true);
    try {
      const found = await findFreeable();
      if (!found) {
        showAlert(
          'Can’t reach your server',
          'Platen checks with it first, so nothing is removed that it does not have.',
          undefined,
          { icon: 'cloud-offline-outline' },
        );
        return;
      }
      if (found.ids.length === 0) {
        showAlert(
          'Nothing to free up',
          'Platen has none of the photos still on this phone, so there is nothing to remove.',
          undefined,
          { icon: 'checkmark-circle-outline', tone: 'accent' },
        );
        return;
      }
      const size = found.bytes > 0 ? ` That frees about ${formatBytes(found.bytes)}.` : '';
      showAlert(
        `Remove ${itemCount(found.ids.length)} from this phone?`,
        `They are in Platen, and stay there.${size}`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Remove',
            style: 'destructive',
            onPress: async () => {
              try {
                const freed = await freeUp(found);
                if (freed.count === 0) return;
                await refresh();
                showToast(
                  `Freed ${freed.bytes > 0 ? `about ${formatBytes(freed.bytes)}` : `${itemCount(freed.count)}`}`,
                  { tone: 'success' },
                );
              } catch (err) {
                showError('Could not remove them', err);
              }
            },
          },
        ],
        { icon: 'phone-portrait-outline', tone: 'accent' },
      );
    } catch (err) {
      showError('Could not check', err);
    } finally {
      setFreeing(false);
    }
  };

  const startBackup = async (ignoreConditions = false) => {
    if (!(await ensurePermission())) {
      showAlert('Photo access needed', 'Grant photo library access to run a backup.');
      return;
    }

    cancelRef.current = { cancelled: false };
    setRunning(true);
    setProgress(null);

    try {
      const result = await runBackup({
        trigger: 'manual',
        onProgress: setProgress,
        signal: cancelRef.current,
        ignoreConditions,
      });

      if (result.blocked) {
        const done = result.uploaded + result.skipped;
        showAlert(
          done > 0 ? 'Backup paused' : 'Backup is waiting',
          `${done > 0 ? `${done} item(s) backed up, then stopped. ` : ''}${result.blocked} You can change this under Backup settings below, or upload now anyway.`,
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'Back up anyway', onPress: () => void startBackup(true) },
          ],
        );
      } else if (result.failed > 0) {
        showAlert(
          'Backup finished with problems',
          `${result.uploaded} uploaded, ${result.skipped} already on the server, ${result.failed} failed. Failed items are retried on the next run.`,
        );
      }
    } catch (err) {
      showError('Backup failed', err);
    } finally {
      setRunning(false);
      setProgress(null);
      await refresh();
      void refreshWidgets();
    }
  };

  if (!settings || !stats) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  // Live while a backup runs: each photo sent raises the level.
  const sentThisRun = running && progress ? progress.current - 1 : 0;
  const backedUp = Math.min(stats.total, stats.total - stats.pending + sentThisRun);
  const fraction = stats.total > 0 ? backedUp / stats.total : 1;
  const percent = Math.round(fraction * 100);
  const complete = stats.pending === 0 && !running;

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      {/* --- status ---------------------------------------------------- */}
      <View style={styles.card}>
        <View style={styles.orb}>
          <LiquidOrb
            progress={fraction}
            active={running}
            palette={palette}
            drop={progress?.uri ? { key: `${progress.current}:${progress.filename}`, uri: progress.uri } : null}
          >
            {complete ? (
              <Ionicons name="checkmark" size={52} color="#fff" />
            ) : (
              // Over the liquid once it reaches the middle: white reads on it in both themes.
              <Text style={[styles.bigNumber, fraction >= 0.55 && styles.bigNumberOnLiquid]}>{percent}%</Text>
            )}
          </LiquidOrb>
        </View>
        <Text style={[styles.bigLabel, styles.centered]}>
          {stats.pending === 0
            ? 'Everything is backed up'
            : `${stats.pending.toLocaleString()} of ${stats.total.toLocaleString()} still to upload`}
        </Text>

        {stats.lastRun && (
          <Text style={[styles.muted, styles.centered]}>
            Last run {new Date(stats.lastRun).toLocaleString()}
          </Text>
        )}
        {waitingFor && settings.enabled && stats.pending > 0 && (
          <Text style={[styles.waiting, styles.centered]}>{waitingFor}</Text>
        )}
      </View>

      {/* --- run now ---------------------------------------------------- */}
      {running ? (
        <View style={styles.card}>
          <Text style={styles.rowTitle}>Backing up…</Text>
          {progress && (
            <>
              <Text style={styles.muted} numberOfLines={1}>
                {progress.filename}
              </Text>
              <View style={styles.bar}>
                <View
                  style={[
                    styles.barFill,
                    { width: `${Math.round((progress.current / progress.total) * 100)}%` },
                  ]}
                />
              </View>
              <Text style={styles.muted}>
                {progress.current} of {progress.total}
              </Text>
            </>
          )}
          <Pressable
            style={[styles.button, styles.buttonSecondary]}
            onPress={() => {
              cancelRef.current.cancelled = true;
            }}
          >
            <Text style={styles.buttonSecondaryText}>Stop</Text>
          </Pressable>
        </View>
      ) : (
        <Pressable style={styles.button} onPress={() => void startBackup()}>
          <Text style={styles.buttonText}>
            {stats.pending > 0 ? `Back up ${stats.pending.toLocaleString()} items` : 'Check for new photos'}
          </Text>
        </Pressable>
      )}

      {/* --- free up space ---------------------------------------------- */}
      <View style={styles.card}>
        <Text style={styles.rowTitle}>Free up space</Text>
        <Text style={styles.rowSubtitle}>
          Removes photos and videos from this phone that are already in Platen. They stay in Platen
          {phoneHasTrash() ? ', and in the phone’s trash for 30 days.' : '.'}
        </Text>
        <Pressable
          style={[styles.button, styles.buttonSecondary]}
          disabled={freeing}
          onPress={() => void startFreeUp()}
        >
          {freeing ? (
            <ActivityIndicator color={palette.textPrimary} />
          ) : (
            <Text style={styles.buttonSecondaryText}>Free up space</Text>
          )}
        </Pressable>
      </View>

      {/* --- settings --------------------------------------------------- */}
      <View style={styles.card}>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>Automatic backup</Text>
            <Text style={styles.rowSubtitle}>
              {Platform.OS === 'ios'
                ? 'Runs when you open the app, and in the background when iOS allows it.'
                : 'Runs periodically in the background, and when you open the app.'}
            </Text>
          </View>
          <Switch
            value={settings.enabled}
            onValueChange={toggleEnabled}
            trackColor={{ true: palette.accent, false: palette.surfaceHover }}
            thumbColor="#fff"
          />
        </View>

        <View style={styles.divider} />

        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>Wi-Fi only</Text>
            <Text style={styles.rowSubtitle}>Avoid uploading over mobile data.</Text>
          </View>
          <Switch
            value={settings.wifiOnly}
            onValueChange={(wifiOnly) => void updateRule({ wifiOnly })}
            trackColor={{ true: palette.accent, false: palette.surfaceHover }}
            thumbColor="#fff"
          />
        </View>

        <View style={styles.divider} />

        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>Only while charging</Text>
            <Text style={styles.rowSubtitle}>
              Wait until the phone is plugged in, so a big backlog never drains the battery.
            </Text>
          </View>
          <Switch
            value={settings.chargingOnly}
            onValueChange={(chargingOnly) => void updateRule({ chargingOnly })}
            trackColor={{ true: palette.accent, false: palette.surfaceHover }}
            thumbColor="#fff"
          />
        </View>

        <View style={styles.divider} />

        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>Include videos</Text>
            <Text style={styles.rowSubtitle}>Videos are large; turn this off to back up stills only.</Text>
          </View>
          <Switch
            value={settings.includeVideos}
            onValueChange={async (includeVideos) => {
              await setSettings({ includeVideos });
              setLocalSettings({ ...settings, includeVideos });
              await refresh();
            }}
            trackColor={{ true: palette.accent, false: palette.surfaceHover }}
            thumbColor="#fff"
          />
        </View>
      </View>

      {backgroundNote && (
        <View style={[styles.card, styles.warning]}>
          <Text style={styles.warningText}>{backgroundNote}</Text>
        </View>
      )}

      {/* --- iOS honesty ------------------------------------------------ */}
      {Platform.OS === 'ios' && (
        <Text style={styles.footnote}>
          iOS does not allow apps to upload continuously in the background. Platen syncs every
          time you open it, and takes whatever background windows iOS offers — which become more
          frequent the more often you use the app.
        </Text>
      )}

      {/* --- phone albums ------------------------------------------------ */}
      {mirror && (
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Phone albums in Platen</Text>
              <Text style={styles.rowSubtitle}>
                Each album on this phone (not the camera roll) becomes a private Platen album, kept in step as
                photos come and go, ready to share. It fills in as its photos are backed up.
              </Text>
            </View>
            <Switch
              value={mirror.on}
              onValueChange={async (on) => {
                await setMirroring(on);
                setMirror({ ...mirror, on });
                if (on) void syncPhoneAlbums().then(refresh).catch(() => {});
              }}
              trackColor={{ true: palette.accent, false: palette.surfaceHover }}
              thumbColor="#fff"
            />
          </View>
          {mirror.on && (
            <Text style={styles.muted}>
              {mirror.mirrored === 0
                ? mirror.lastSync
                  ? 'No phone albums to show yet.'
                  : 'Not synced yet.'
                : `${mirror.mirrored} ${mirror.mirrored === 1 ? 'album' : 'albums'}`}
              {mirror.pendingPhotos > 0 ? ` · ${itemCount(mirror.pendingPhotos)} waiting for backup` : ''}
              {mirror.lastSync ? ` · synced ${timeAgo(mirror.lastSync)}` : ''}
            </Text>
          )}
          {mirror.on && mirror.stopped > 0 && (
            <Pressable
              style={[styles.button, styles.buttonSecondary]}
              onPress={async () => {
                await resumeStoppedMirrors();
                await syncPhoneAlbums().catch(() => 0);
                await refresh();
              }}
            >
              <Text style={styles.buttonSecondaryText}>
                Mirror the {mirror.stopped} stopped {mirror.stopped === 1 ? 'album' : 'albums'} again
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {/* --- recent runs: why a backup ran or waited ---------------------- */}
      <View style={styles.card}>
        <Text style={styles.rowTitle}>Recent runs</Text>
        <Text style={styles.rowSubtitle}>
          {scheduled === false
            ? 'Background backup is not scheduled. It is scheduled again whenever Platen opens.'
            : lastBackground
              ? `Background backup last ran ${timeAgo(lastBackground.at)} (${describeRun(lastBackground).toLowerCase()}).`
              : 'Background backup is scheduled, and has not run yet.'}
          {device ? ` Right now: ${describeDevice(device)}.` : ''}
        </Text>
        {runLog.length === 0 ? (
          <Text style={styles.muted}>Nothing yet.</Text>
        ) : (
          runLog.slice(0, 8).map((entry) => (
            <View key={`${entry.at}-${entry.trigger}`} style={styles.logRow}>
              <Text style={styles.muted}>
                {timeAgo(entry.at)} · {triggerLabel(entry.trigger)}
              </Text>
              <Text style={[styles.logText, entry.outcome === 'failed' && styles.logFailed]}>{describeRun(entry)}</Text>
              {entry.device && entry.outcome !== 'uploaded' && entry.outcome !== 'up-to-date' && (
                <Text style={styles.muted}>Saw: {describeDevice(entry.device)}</Text>
              )}
            </View>
          ))
        )}
        {Platform.OS === 'android' && (
          <>
            <Text style={styles.rowSubtitle}>
              Backups only when you open Platen? Android may be keeping it asleep: in Platen’s app settings, set
              Battery to Unrestricted (on Samsung, also take it off Sleeping apps).
            </Text>
            <Pressable style={[styles.button, styles.buttonSecondary]} onPress={() => void Linking.openSettings()}>
              <Text style={styles.buttonSecondaryText}>Open Platen’s app settings</Text>
            </Pressable>
          </>
        )}
      </View>

      {/* --- troubleshooting -------------------------------------------- */}
      <View style={styles.card}>
        <Text style={styles.rowTitle}>Troubleshooting</Text>

        <Pressable
          style={[styles.button, styles.buttonSecondary]}
          onPress={async () => {
            const count = await syncLedgerFromServer();
            await refresh();
            showAlert(
              'Synced with server',
              `Matched ${count.toLocaleString()} items already backed up from this device.`,
            );
          }}
        >
          <Text style={styles.buttonSecondaryText}>Re-sync with server</Text>
        </Pressable>

        <Pressable
          style={[styles.button, styles.buttonSecondary]}
          onPress={() =>
            showAlert(
              'Re-check every photo?',
              'Platen will offer your whole library again. Anything the server already has is detected and skipped, so nothing is duplicated — it just takes longer.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Re-check',
                  style: 'destructive',
                  onPress: async () => {
                    await resetLedger();
                    await refresh();
                  },
                },
              ],
            )
          }
        >
          <Text style={styles.buttonSecondaryText}>Forget local upload history</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceBase,
    },
    card: {
      padding: spacing.lg,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
      borderWidth: 1,
      borderColor: p.borderSubtle,
      gap: spacing.sm,
    },
    bigNumber: {
      fontSize: 44,
      fontWeight: '700',
      color: p.textPrimary,
      letterSpacing: -1,
    },
    bigNumberOnLiquid: {
      color: '#fff',
      textShadowColor: 'rgba(0,0,0,0.25)',
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 6,
    },
    bigLabel: { fontSize: fontSize.md, color: p.textSecondary },
    orb: { alignItems: 'center', marginTop: -spacing.sm },
    centered: { textAlign: 'center' },
    bar: {
      height: 6,
      marginTop: spacing.sm,
      borderRadius: radius.full,
      backgroundColor: p.surfaceHover,
      overflow: 'hidden',
    },
    barFill: { height: '100%', borderRadius: radius.full, backgroundColor: p.accent },
    muted: { fontSize: fontSize.xs, color: p.textTertiary },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    rowText: { flex: 1, gap: 2 },
    rowTitle: { fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary },
    rowSubtitle: { fontSize: fontSize.xs, color: p.textSecondary, lineHeight: 17 },
    divider: { height: 1, backgroundColor: p.borderSubtle, marginVertical: spacing.xs },
    button: {
      height: 50,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.md,
      backgroundColor: p.accent,
    },
    buttonText: { fontSize: fontSize.md, fontWeight: '600', color: p.accentContrast },
    buttonSecondary: {
      height: 44,
      marginTop: spacing.sm,
      backgroundColor: p.surfaceOverlay,
      borderWidth: 1,
      borderColor: p.borderDefault,
    },
    buttonSecondaryText: { fontSize: fontSize.sm, fontWeight: '500', color: p.textPrimary },
    warning: { backgroundColor: p.dangerMuted, borderColor: p.danger },
    warningText: { fontSize: fontSize.sm, color: p.danger, lineHeight: 19 },
    waiting: { fontSize: fontSize.sm, color: p.accent, fontWeight: '600' },
    logRow: { gap: 1, paddingVertical: 2 },
    logText: { fontSize: fontSize.sm, color: p.textPrimary },
    logFailed: { color: p.danger },
    footnote: {
      fontSize: fontSize.xs,
      color: p.textTertiary,
      lineHeight: 18,
      paddingHorizontal: spacing.xs,
    },
  });
