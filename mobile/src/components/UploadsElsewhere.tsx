import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from '../lib/api';
import { getDeviceId } from '../lib/backup';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { describeUpload } from '../lib/uploadStatus';
import type { UploadActivity } from '../types';
import { PressableScale } from './PressableScale';

const WATCH_MS = 4_000;
const IDLE_MS = 20_000;
const ICONS = { web: 'globe-outline', phone: 'phone-portrait-outline', desktop: 'desktop-outline' } as const;

/** What the person's other devices are uploading. Takes no room when that is nothing. */
export function UploadsElsewhere() {
  const { palette, user } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [uploads, setUploads] = useState<UploadActivity[]>([]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!user) return;
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      clearTimeout(timer);
      if (over || AppState.currentState !== 'active') return;
      let next: UploadActivity[] = [];
      try {
        const [all, own] = await Promise.all([api.uploadActivity(), getDeviceId()]);
        next = all.filter((one) => one.deviceId !== own && (one.state !== 'done' || one.secondsAgo < 60));
      } catch {
        // Offline, or a server from before this existed.
      }
      if (over) return;
      setUploads(next);
      const going = next.some(({ state }) => state === 'uploading' || state === 'waiting');
      clearTimeout(timer);
      timer = setTimeout(() => void look(), going ? WATCH_MS : IDLE_MS);
    };
    void look();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void look();
    });
    return () => {
      over = true;
      clearTimeout(timer);
      subscription.remove();
    };
  }, [user]);

  const hide = useCallback((upload: UploadActivity) => {
    setHidden((before) => new Set(before).add(`${upload.deviceId} ${upload.startedAt}`));
    if (upload.state === 'stopped') void api.forgetUpload(upload.deviceId).catch(() => {});
  }, []);

  return uploads
    .filter((one) => !hidden.has(`${one.deviceId} ${one.startedAt}`))
    .map((upload) => {
      const { detail, fraction } = describeUpload(upload);
      return (
        <View key={upload.deviceId} style={styles.card} accessible accessibilityLabel={`${upload.deviceName}: ${detail}`}>
          <Ionicons name={ICONS[upload.kind]} size={20} color={palette.accentText} />
          <View style={styles.words}>
            <Text style={styles.name} numberOfLines={1}>
              {upload.deviceName}
            </Text>
            <Text style={styles.detail} numberOfLines={2}>
              {detail}
            </Text>
            {fraction !== null && (
              <View style={styles.bar}>
                <View style={[styles.fill, { width: `${fraction * 100}%` }]} />
              </View>
            )}
          </View>
          <PressableScale onPress={() => hide(upload)} hitSlop={12} accessibilityRole="button" accessibilityLabel="Hide">
            <Ionicons name="close" size={18} color={palette.textTertiary} />
          </PressableScale>
        </View>
      );
    });
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      marginHorizontal: spacing.lg,
      marginBottom: spacing.sm,
      padding: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: p.chip,
      borderWidth: 1,
      borderColor: p.borderSubtle,
    },
    words: { flex: 1, gap: 2 },
    name: { fontSize: fontSize.sm, fontWeight: '600', color: p.textPrimary },
    detail: { fontSize: fontSize.sm, color: p.textSecondary },
    bar: { height: 3, marginTop: spacing.xs, borderRadius: radius.full, overflow: 'hidden', backgroundColor: p.borderDefault },
    fill: { height: 3, borderRadius: radius.full, backgroundColor: p.accent },
  });
