import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import type { VideoPlayer } from 'expo-video';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { PressableScale } from './PressableScale';
import { haptic } from '../lib/nativeMedia';
import { dark, fontSize, radius, spacing } from '../lib/theme';
import {
  atEnd,
  formatClock,
  formatFrameTime,
  frameAt,
  jogFrame,
  lastFrameOf,
  PX_PER_FRAME,
  seekTime,
  seekToFrame,
  stepFrame,
  tickKind,
} from '../lib/frameStep';

/** How tall the controls are, for laying out what goes above them. */
export const VIDEO_CONTROLS_HEIGHT = 92;

/** A seek is taken to have landed after this long; until then the player still reports where it was. */
const SETTLE_MS = 700;
/** Holding a step button: the first repeat after this long, then one every REPEAT_MS. */
const HOLD_MS = 380;
const REPEAT_MS = 110;
/** At most one haptic tick this often while dragging through frames. */
const TICK_MS = 35;

/**
 * The viewer's controls for the video being looked at, over the bottom of it:
 * play and pause, a seek bar, sound, and stepping a frame at a time, either
 * with the arrows (hold to keep going) or by dragging the frame strip.
 *
 * In place of the player's own controls, so they match the viewer's glass
 * bars and come and go with them.
 *
 * `onActivity` hears of every touch: `held` while a finger stays on the seek
 * bar, the strip or an arrow, then false as it lifts (and for a tap), so the
 * viewer keeps the controls up while they are in use.
 */
export function VideoControls({
  player,
  width,
  onActivity,
  accent = dark.accent,
}: {
  player: VideoPlayer;
  width: number;
  onActivity?: (held: boolean) => void;
  /** The seek bar's fill and the strip's marker: the viewer's ambient accent (lib/ambient). */
  accent?: string;
}) {
  const [time, setTime] = useState(() => player.currentTime);
  const [duration, setDuration] = useState(() => player.duration);
  const [playing, setPlaying] = useState(() => player.playing);
  const [muted, setMuted] = useState(() => player.muted);
  const [scrubbing, setScrubbing] = useState(false);
  const [trackWidth, setTrackWidth] = useState(0);
  const [stripWidth, setStripWidth] = useState(0);

  // Where the last seek went, and until when the player's own reports of
  // where it is are behind it and ignored. Quick steps go on from here.
  const target = useRef<{ time: number; until: number } | null>(null);
  // A finger is moving the video (seek bar or strip).
  const holding = useRef(false);
  const repeat = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resume = useRef(false);
  const jog = useRef({ start: 0, frame: -1, tickedAt: 0 });

  useEffect(() => {
    const subscriptions = [
      player.addListener('timeUpdate', ({ currentTime }) => {
        if (holding.current || (target.current && Date.now() < target.current.until)) return;
        setTime(currentTime);
        setDuration((known) => (known === player.duration ? known : player.duration));
      }),
      player.addListener('playingChange', ({ isPlaying }) => {
        setPlaying(isPlaying);
        if (isPlaying) target.current = null;
      }),
      player.addListener('mutedChange', ({ muted: now }) => setMuted(now)),
      player.addListener('statusChange', ({ status }) => {
        if (status === 'readyToPlay') setDuration(player.duration);
      }),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.remove();
      if (repeat.current) clearTimeout(repeat.current);
    };
  }, [player]);

  /** Where the video is, or is about to be once the last seek lands. */
  const position = () => (target.current && Date.now() < target.current.until ? target.current.time : player.currentTime);
  const seek = (to: number) => {
    player.currentTime = to;
    target.current = { time: to, until: Date.now() + SETTLE_MS };
    setTime(to);
  };

  const togglePlay = () => {
    onActivity?.(false);
    haptic('tap');
    if (player.playing) {
      player.pause();
      return;
    }
    if (atEnd(position(), player.duration)) player.replay();
    player.play();
  };

  // --- a frame at a time, with the arrows ----------------------------------
  const step = (direction: 1 | -1) => {
    if (player.playing) player.pause();
    seek(stepFrame(position(), direction, player.duration));
    haptic('tick');
  };
  const holdStep = (direction: 1 | -1) => {
    onActivity?.(true);
    step(direction);
    const again = () => {
      step(direction);
      repeat.current = setTimeout(again, REPEAT_MS);
    };
    repeat.current = setTimeout(again, HOLD_MS);
  };
  const releaseStep = () => {
    if (repeat.current) clearTimeout(repeat.current);
    repeat.current = null;
    onActivity?.(false);
  };

  // --- the seek bar: touch or drag anywhere along it ------------------------
  const seekBar = Gesture.Pan()
    .runOnJS(true)
    .minDistance(0)
    .onBegin((event) => {
      holding.current = true;
      onActivity?.(true);
      resume.current = player.playing;
      if (resume.current) player.pause();
      setScrubbing(true);
      seek(seekTime(event.x, trackWidth, player.duration));
    })
    .onUpdate((event) => seek(seekTime(event.x, trackWidth, player.duration)))
    .onFinalize(() => {
      holding.current = false;
      onActivity?.(false);
      setScrubbing(false);
      if (resume.current) player.play();
      resume.current = false;
    });

  // --- the frame strip: drag it like film, a frame per few points -----------
  const strip = Gesture.Pan()
    .runOnJS(true)
    .activeOffsetX([-3, 3])
    .onBegin(() => onActivity?.(true))
    .onStart(() => {
      holding.current = true;
      if (player.playing) player.pause();
      const frame = frameAt(position());
      jog.current = { start: frame, frame, tickedAt: 0 };
    })
    .onUpdate((event) => {
      const frame = jogFrame(jog.current.start, event.translationX, player.duration);
      if (frame === jog.current.frame) return;
      jog.current.frame = frame;
      seek(seekToFrame(frame, player.duration));
      const now = Date.now();
      if (now - jog.current.tickedAt > TICK_MS) {
        jog.current.tickedAt = now;
        haptic('tick');
      }
    })
    .onFinalize(() => {
      holding.current = false;
      onActivity?.(false);
    });

  const progress = duration > 0 ? Math.min(1, time / duration) : 0;
  const frame = frameAt(time);
  const lastFrame = lastFrameOf(duration);
  const reach = Math.ceil(stripWidth / 2 / PX_PER_FRAME) + 1;
  const ticks: { offset: number; kind: ReturnType<typeof tickKind> }[] = [];
  if (stripWidth > 0) {
    for (let offset = -reach; offset <= reach; offset++) {
      const at = frame + offset;
      if (at >= 0 && at <= lastFrame) ticks.push({ offset, kind: tickKind(at) });
    }
  }
  const thumb = scrubbing ? 18 : 14;

  return (
    <View style={[styles.card, { width }]}>
      {Platform.OS === 'ios' ? (
        <BlurView style={StyleSheet.absoluteFill} intensity={40} tint="dark" />
      ) : (
        // Android's blur is still experimental: a deeper tint and a light top edge instead.
        <View style={[StyleSheet.absoluteFill, styles.sheen]} />
      )}
      <View style={[StyleSheet.absoluteFill, styles.tint]} />

      <View style={styles.row}>
        <PressableScale
          style={styles.play}
          scaleTo={0.88}
          onPress={togglePlay}
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Pause' : 'Play'}
        >
          <Ionicons name={playing ? 'pause' : 'play'} size={20} color="#fff" style={playing ? undefined : styles.playNudge} />
        </PressableScale>
        <Text style={[styles.time, styles.timeNow]}>{formatFrameTime(time)}</Text>
        <GestureDetector gesture={seekBar}>
          <View
            style={styles.seekArea}
            onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel="Position"
            accessibilityValue={{ text: `${formatClock(time)} of ${formatClock(duration)}` }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(event) =>
              seek(Math.max(0, Math.min(player.duration, position() + (event.nativeEvent.actionName === 'increment' ? 5 : -5))))
            }
          >
            <View style={[styles.track, scrubbing && styles.trackScrubbing]}>
              <View style={[styles.trackFill, { width: `${progress * 100}%`, backgroundColor: accent }]} />
            </View>
            <View
              pointerEvents="none"
              style={[
                styles.thumb,
                { width: thumb, height: thumb, borderRadius: thumb / 2, top: (ROW_HEIGHT - thumb) / 2, left: progress * trackWidth - thumb / 2 },
              ]}
            />
          </View>
        </GestureDetector>
        <Text style={[styles.time, styles.timeTotal]}>{formatClock(duration)}</Text>
        <PressableScale
          style={styles.iconButton}
          scaleTo={0.85}
          hitSlop={6}
          onPress={() => {
            onActivity?.(false);
            haptic('tap');
            player.muted = !player.muted;
            setMuted(player.muted);
          }}
          accessibilityRole="button"
          accessibilityLabel={muted ? 'Turn sound on' : 'Mute'}
        >
          <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={18} color="rgba(255,255,255,0.85)" />
        </PressableScale>
      </View>

      <View style={styles.row}>
        <PressableScale
          style={styles.stepButton}
          scaleTo={0.85}
          hitSlop={6}
          onPressIn={() => holdStep(-1)}
          onPressOut={releaseStep}
          accessibilityRole="button"
          accessibilityLabel="Back one frame"
          accessibilityActions={[{ name: 'activate' }]}
          onAccessibilityAction={() => step(-1)}
        >
          <Ionicons name="caret-back" size={16} color="#fff" />
        </PressableScale>
        <GestureDetector gesture={strip}>
          <View
            style={styles.strip}
            onLayout={(event) => setStripWidth(event.nativeEvent.layout.width)}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel="Frames"
            accessibilityHint="Drag left or right to move a frame at a time"
            accessibilityValue={{ text: formatFrameTime(time) }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(event) => step(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
          >
            {ticks.map(({ offset, kind }) => (
              <View
                key={offset}
                pointerEvents="none"
                style={[styles.tick, tickStyles[kind], { left: stripWidth / 2 + offset * PX_PER_FRAME - 1 }]}
              />
            ))}
            <View pointerEvents="none" style={[styles.marker, { left: stripWidth / 2 - 1.5, backgroundColor: accent }]} />
          </View>
        </GestureDetector>
        <PressableScale
          style={styles.stepButton}
          scaleTo={0.85}
          hitSlop={6}
          onPressIn={() => holdStep(1)}
          onPressOut={releaseStep}
          accessibilityRole="button"
          accessibilityLabel="Forward one frame"
          accessibilityActions={[{ name: 'activate' }]}
          onAccessibilityAction={() => step(1)}
        >
          <Ionicons name="caret-forward" size={16} color="#fff" />
        </PressableScale>
      </View>
    </View>
  );
}

const ROW_HEIGHT = 40;
const STRIP_HEIGHT = 28;

const styles = StyleSheet.create({
  card: {
    height: VIDEO_CONTROLS_HEIGHT,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    justifyContent: 'center',
    borderRadius: radius.xl,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: 'rgba(255,255,255,0.14)',
    elevation: 12,
  },
  tint: { backgroundColor: Platform.OS === 'ios' ? 'rgba(20,20,24,0.5)' : 'rgba(24,24,30,0.88)' },
  sheen: { borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.10)', borderRadius: radius.xl },
  row: { height: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center' },
  play: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  // The play triangle's weight sits left of its box: a nudge centres it by eye.
  playNudge: { marginLeft: 2 },
  time: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: fontSize.xs,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  timeNow: { minWidth: 58, marginLeft: spacing.sm },
  timeTotal: { minWidth: 34, textAlign: 'right' },
  seekArea: { flex: 1, height: ROW_HEIGHT, justifyContent: 'center', marginHorizontal: spacing.sm },
  track: { height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.22)' },
  trackScrubbing: { height: 6, borderRadius: 3 },
  trackFill: { height: '100%', backgroundColor: dark.accent },
  thumb: {
    position: 'absolute',
    backgroundColor: '#fff',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 3,
  },
  iconButton: { width: 32, height: ROW_HEIGHT, alignItems: 'center', justifyContent: 'center', marginLeft: spacing.xs },
  stepButton: { width: 40, height: ROW_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  strip: {
    flex: 1,
    height: STRIP_HEIGHT,
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  tick: { position: 'absolute', width: 2, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.35)' },
  marker: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 3,
    borderRadius: 1.5,
    backgroundColor: dark.accent,
  },
});

/** Each mark centred down the strip: a second's tallest, every fifth frame next. */
const tickStyles = StyleSheet.create({
  second: { height: 18, top: (STRIP_HEIGHT - 18) / 2, backgroundColor: 'rgba(255,255,255,0.8)' },
  fifth: { height: 12, top: (STRIP_HEIGHT - 12) / 2, backgroundColor: 'rgba(255,255,255,0.5)' },
  frame: { height: 6, top: (STRIP_HEIGHT - 6) / 2 },
});
