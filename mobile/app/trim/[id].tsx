import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PressableScale } from '../../src/components/PressableScale';
import { getGalleryLinks } from '../../src/lib/backup';
import { deleteTargets } from '../../src/lib/deletePlan';
import { showError, showToast } from '../../src/lib/dialog';
import { saveEditedCopy } from '../../src/lib/editSave';
import { findAsset } from '../../src/lib/findAsset';
import { useMediaAuth } from '../../src/lib/mediaAuth';
import { haptic, trimVideo } from '../../src/lib/nativeMedia';
import { useSession } from '../../src/lib/session';
import { downloadOriginal } from '../../src/lib/shareMedia';
import { fontSize, radius, spacing } from '../../src/lib/theme';
import type { Asset } from '../../src/types';

/**
 * Trimming a video: drag the two ends of the bar to keep the part between
 * them, and save it as a new video next to the original (which is never
 * changed). The cut is made without re-encoding, so it is quick and loses no
 * quality; it starts at the nearest keyframe at or before the chosen start.
 */

const HANDLE = 28;
/** The shortest a trimmed video can be. */
const MIN_SECONDS = 1;

function clock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export default function TrimScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const auth = useMediaAuth();

  const [asset, setAsset] = useState<Asset | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [origin, setOrigin] = useState<{ serverId: string | null; onPhone: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [range, setRange] = useState({ start: 0, end: 1 });
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [trackWidth, setTrackWidth] = useState(0);

  const player = useVideoPlayer(null, (instance) => {
    instance.loop = false;
    instance.timeUpdateEventInterval = 0.1;
  });

  // --- load ---------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const found = await findAsset(id);
        if (found.type !== 'video') throw new Error('Only videos can be trimmed.');
        const { links, backedUp } = await getGalleryLinks();
        const [where] = deleteTargets([found], links, backedUp);
        let file: string;
        if (where?.phoneId) {
          const info = await MediaLibrary.getAssetInfoAsync(where.phoneId);
          file = info.localUri ?? info.uri;
        } else {
          if (!auth?.token) throw new Error('Connect to your server to trim a video that is not on this phone.');
          file = await downloadOriginal(found, auth);
        }
        if (cancelled) return;
        setAsset(found);
        setOrigin({ serverId: where?.serverId ?? null, onPhone: where?.phoneId != null });
        setSource(file);
        if (found.durationMs) setDuration(found.durationMs / 1000);
        player.replace(file);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not open this video.');
      }
    })();
    return () => {
      cancelled = true;
    };
    // `auth` is read once: a refreshed token must not reload the video.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // --- playback between the two ends ------------------------------------------------------
  const playhead = useSharedValue(0);
  useEffect(() => {
    const status = player.addListener('statusChange', ({ status: now }) => {
      if (now === 'readyToPlay' && player.duration > 0) setDuration(player.duration);
    });
    const playingSub = player.addListener('playingChange', ({ isPlaying }) => setPlaying(isPlaying));
    const time = player.addListener('timeUpdate', ({ currentTime }) => {
      if (duration > 0) playhead.value = currentTime / duration;
      // Plays the kept part over and over, as a preview of the result.
      if (duration > 0 && currentTime >= range.end * duration) player.currentTime = range.start * duration;
    });
    return () => {
      status.remove();
      playingSub.remove();
      time.remove();
    };
  }, [player, duration, range, playhead]);

  const togglePlay = () => {
    if (playing) {
      player.pause();
      return;
    }
    const now = player.currentTime;
    if (now < range.start * duration || now >= range.end * duration - 0.1) player.currentTime = range.start * duration;
    player.play();
  };

  // --- the range bar, on the UI thread --------------------------------------------------
  const start = useSharedValue(0);
  const end = useSharedValue(1);
  const dragFrom = useSharedValue(0);
  const width = useSharedValue(1);
  const minFraction = useSharedValue(0);
  useEffect(() => {
    width.value = Math.max(1, trackWidth);
  }, [trackWidth, width]);
  useEffect(() => {
    minFraction.value = duration > 0 ? Math.min(1, MIN_SECONDS / duration) : 0;
  }, [duration, minFraction]);

  const seekTo = useCallback(
    (fraction: number) => {
      if (duration > 0) player.currentTime = fraction * duration;
    },
    [player, duration],
  );
  const commit = useCallback((nextStart: number, nextEnd: number) => setRange({ start: nextStart, end: nextEnd }), []);
  const beginDrag = useCallback(() => {
    player.pause();
    haptic('tick');
  }, [player]);

  const startGesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onBegin(() => {
          dragFrom.value = start.value;
          runOnJS(beginDrag)();
        })
        .onUpdate((event) => {
          const next = Math.min(end.value - minFraction.value, Math.max(0, dragFrom.value + event.translationX / width.value));
          start.value = next;
          runOnJS(seekTo)(next);
        })
        .onFinalize(() => runOnJS(commit)(start.value, end.value)),
    [beginDrag, commit, dragFrom, end, minFraction, seekTo, start, width],
  );
  const endGesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onBegin(() => {
          dragFrom.value = end.value;
          runOnJS(beginDrag)();
        })
        .onUpdate((event) => {
          const next = Math.max(start.value + minFraction.value, Math.min(1, dragFrom.value + event.translationX / width.value));
          end.value = next;
          runOnJS(seekTo)(next);
        })
        .onFinalize(() => runOnJS(commit)(start.value, end.value)),
    [beginDrag, commit, dragFrom, end, minFraction, seekTo, start, width],
  );

  const keptStyle = useAnimatedStyle(() => ({
    left: start.value * width.value,
    width: (end.value - start.value) * width.value,
  }));
  const startHandleStyle = useAnimatedStyle(() => ({ left: start.value * width.value - HANDLE / 2 }));
  const endHandleStyle = useAnimatedStyle(() => ({ left: end.value * width.value - HANDLE / 2 }));
  const playheadStyle = useAnimatedStyle(() => ({
    left: Math.min(end.value, Math.max(start.value, playhead.value)) * width.value - 1,
  }));

  // --- save --------------------------------------------------------------------------------
  const trimmed = range.start > 0.001 || range.end < 0.999;
  const save = async () => {
    if (!asset || !origin || !source || saving || duration <= 0) return;
    setSaving(true);
    player.pause();
    try {
      const output = `${FileSystem.cacheDirectory}trims/${Date.now()}.mp4`;
      await trimVideo(source, output, range.start * duration * 1000, range.end * duration * 1000);
      const result = await saveEditedCopy(output, {
        serverId: origin.serverId,
        onPhone: origin.onPhone,
        takenAt: asset.takenAt,
        filename: asset.originalFilename,
        video: true,
      });
      router.back();
      showToast(result.inPlaten ? 'Saved as a copy, next to the original' : 'Saved as a copy on this phone', {
        tone: 'success',
      });
    } catch (err) {
      showError('Could not trim the video', err);
      setSaving(false);
    }
  };

  const keptSeconds = (range.end - range.start) * duration;

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={[styles.topBar, { paddingTop: insets.top + spacing.sm }]}>
        <PressableScale onPress={() => router.back()} hitSlop={12} accessibilityLabel="Cancel">
          <Ionicons name="close" size={26} color="#fff" />
        </PressableScale>
        <Text style={styles.title}>Trim</Text>
        <PressableScale
          onPress={() => void save()}
          disabled={!trimmed || saving}
          style={[styles.save, (!trimmed || saving) && styles.saveDisabled]}
          accessibilityLabel="Save a copy"
        >
          {saving ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.saveText}>Save copy</Text>}
        </PressableScale>
      </View>

      <Pressable style={styles.stage} onPress={togglePlay} disabled={!source}>
        {error ? (
          <Text style={styles.message}>{error}</Text>
        ) : !source ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <>
            <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="contain" nativeControls={false} />
            {!playing && (
              <View style={styles.playBadge} pointerEvents="none">
                <Ionicons name="play" size={30} color="#fff" />
              </View>
            )}
          </>
        )}
      </Pressable>

      <View style={[styles.controls, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={styles.times}>
          {clock(range.start * duration)} – {clock(range.end * duration)}
          <Text style={styles.length}>{duration > 0 ? `   ${clock(keptSeconds)} kept` : ''}</Text>
        </Text>

        <View style={styles.track} onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}>
          <View style={styles.rail} />
          <Reanimated.View style={[styles.kept, keptStyle]} />
          <Reanimated.View style={[styles.playhead, playheadStyle]} pointerEvents="none" />
          <GestureDetector gesture={startGesture}>
            <Reanimated.View style={[styles.handle, startHandleStyle]} hitSlop={12}>
              <View style={styles.grip} />
            </Reanimated.View>
          </GestureDetector>
          <GestureDetector gesture={endGesture}>
            <Reanimated.View style={[styles.handle, endHandleStyle]} hitSlop={12}>
              <View style={styles.grip} />
            </Reanimated.View>
          </GestureDetector>
        </View>
      </View>
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: '#000' },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
    },
    title: { color: '#fff', fontSize: fontSize.md, fontWeight: '600' },
    save: {
      minWidth: 96,
      height: 36,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      backgroundColor: p.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    saveDisabled: { opacity: 0.4 },
    saveText: { color: '#fff', fontWeight: '600', fontSize: fontSize.sm },
    stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    message: { color: '#fff', textAlign: 'center', paddingHorizontal: spacing.xl },
    playBadge: {
      width: 64,
      height: 64,
      borderRadius: radius.full,
      backgroundColor: 'rgba(0,0,0,0.45)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    controls: { paddingHorizontal: spacing.xl, paddingTop: spacing.lg, gap: spacing.lg },
    times: { color: '#fff', fontSize: fontSize.sm, fontWeight: '600', textAlign: 'center' },
    length: { color: 'rgba(255,255,255,0.6)', fontWeight: '500' },
    track: { height: 48, justifyContent: 'center' },
    rail: { height: 40, borderRadius: radius.md, backgroundColor: 'rgba(255,255,255,0.12)' },
    kept: {
      position: 'absolute',
      top: 4,
      height: 40,
      borderRadius: radius.md,
      borderWidth: 2,
      borderColor: p.accent,
      backgroundColor: p.accentMuted,
    },
    playhead: { position: 'absolute', top: 2, width: 2, height: 44, borderRadius: 1, backgroundColor: '#fff' },
    handle: {
      position: 'absolute',
      top: 0,
      width: HANDLE,
      height: 48,
      alignItems: 'center',
      justifyContent: 'center',
    },
    grip: { width: 6, height: 28, borderRadius: radius.full, backgroundColor: '#fff' },
  });
