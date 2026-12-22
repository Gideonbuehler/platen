import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, PixelRatio, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { ImageSource } from 'expo-image';
import type { VideoPlayer } from 'expo-video';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Glass } from './Glass';
import { GlassButton } from './GlassControls';
import { PressableScale } from './PressableScale';
import { StoryboardFrame } from './StoryboardFrame';
import type { VideoStoryboard } from '../types';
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
import { fitFrame, frameOfHeight, previewLeft, storyboardFrameAt, stripSlots } from '../lib/storyboard';

/** How tall the controls are, for laying out what goes above them. */
export const VIDEO_CONTROLS_HEIGHT = 94;

/** A seek is taken to have landed after this long; until then the player still reports where it was. */
const SETTLE_MS = 700;
/** Holding a step button: the first repeat after this long, then one every REPEAT_MS. */
const HOLD_MS = 380;
const REPEAT_MS = 110;
/** At most one haptic tick this often while dragging through frames. */
const TICK_MS = 35;
/** The scrubbing preview's frame fits inside a square this many points across. */
const PREVIEW_EDGE = 144;
/** Its card's edge around the frame, and the gap down to the controls. */
const PREVIEW_PAD = 3;
const PREVIEW_BORDER = StyleSheet.hairlineWidth * 2;
const PREVIEW_GAP = spacing.sm;
/** Space between storyboard frames along the frame strip, so they are seen to move. */
const SLOT_GAP = 2;

/**
 * The viewer's controls for the video being looked at, over the bottom of it:
 * a line to seek along and, under it, the video as film, for going a frame at a
 * time, either with the arrows (hold to keep going) or by dragging the film.
 * Each floats over the video by itself, with no panel behind them. Play and
 * pause are in the middle of the video (VideoPlayButton), and sound at the top
 * (VideoMuteButton).
 *
 * In place of the player's own controls, so they match the viewer's glass
 * bars and come and go with them.
 *
 * `onActivity` hears of every touch: `held` while a finger stays on the seek
 * bar, the strip or an arrow, then false as it lifts (and for a tap), so the
 * viewer keeps the controls up while they are in use.
 *
 * With the server's `storyboard` of the video, dragging the seek bar shows
 * the frame for that time in a small card above the finger, and the frame
 * strip shows frames instead of marks. Without one (a video only on the phone,
 * or not processed yet), the bar and strip work as before.
 */
export function VideoControls({
  player,
  width,
  onActivity,
  storyboard,
  storyboardSource,
  accent = dark.accentText,
}: {
  player: VideoPlayer;
  width: number;
  onActivity?: (held: boolean) => void;
  storyboard?: VideoStoryboard | null;
  /** The storyboard image; the same object for as long as it is the same image. */
  storyboardSource?: ImageSource;
  /** The seek bar's fill and the strip's marker: the viewer's ambient accent (lib/ambient). */
  accent?: string;
}) {
  const [time, setTime] = useState(() => player.currentTime);
  const [duration, setDuration] = useState(() => player.duration);
  const [scrubbing, setScrubbing] = useState(false);
  const [trackWidth, setTrackWidth] = useState(0);
  const [stripWidth, setStripWidth] = useState(0);
  // Where the seek bar starts across the card, for putting the preview over the thumb.
  const [rowX, setRowX] = useState(0);
  const [trackX, setTrackX] = useState(0);
  // The storyboard image has loaded (it loads, hidden, as soon as the controls show).
  const [spriteReady, setSpriteReady] = useState(false);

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
        if (isPlaying) target.current = null;
      }),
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
  const thumb = scrubbing ? 20 : 12;
  const board = storyboard && storyboardSource && storyboard.frameCount > 0 ? storyboard : null;
  const preview = board ? fitFrame(board, PREVIEW_EDGE, PREVIEW_EDGE) : null;
  const previewWidth = preview ? PixelRatio.roundToNearestPixel(preview.width) + (PREVIEW_PAD + PREVIEW_BORDER) * 2 : 0;
  const thumbX = rowX + trackX + progress * trackWidth;
  const slot = board && spriteReady ? frameOfHeight(board, STRIP_HEIGHT) : null;
  const slots = board && slot ? stripSlots(time, duration, stripWidth, slot.width + SLOT_GAP, board) : [];

  return (
    <View style={{ width }}>
      {board && preview && storyboardSource && (
        // Always there once the controls are, so the image is loaded before
        // the first drag; seen only while the seek bar is held.
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.preview,
            {
              left: previewLeft(thumbX, previewWidth, width),
              bottom: VIDEO_CONTROLS_HEIGHT + PREVIEW_GAP,
              opacity: scrubbing && spriteReady ? 1 : 0,
            },
          ]}
        >
          <StoryboardFrame
            board={board}
            source={storyboardSource}
            frame={storyboardFrameAt(time, board)}
            width={PixelRatio.roundToNearestPixel(preview.width)}
            height={PixelRatio.roundToNearestPixel(preview.height)}
            scale={preview.scale}
            style={styles.previewFrame}
            onLoad={() => setSpriteReady(true)}
            onError={() => setSpriteReady(false)}
          />
          <Text style={styles.previewTime}>{formatClock(time)}</Text>
        </View>
      )}
      <View style={[styles.controls, { width }]}>
        <View style={styles.seekRow} onLayout={(event) => setRowX(event.nativeEvent.layout.x)}>
          <Text style={[styles.time, styles.timeNow]}>{formatFrameTime(time)}</Text>
          <GestureDetector gesture={seekBar}>
            <View
              style={styles.seekArea}
              onLayout={(event) => {
                setTrackX(event.nativeEvent.layout.x);
                setTrackWidth(event.nativeEvent.layout.width);
              }}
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
        </View>

        <View style={styles.framesRow}>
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
            <Glass radius={STEP / 2} overPhoto />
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
              {board && slot && storyboardSource
                ? // The video itself, as film: frames from the storyboard, moving with the finger.
                  slots.map(({ key, left, width: room, frame: at }) => (
                    <StoryboardFrame
                      key={key}
                      board={board}
                      source={storyboardSource}
                      frame={at}
                      width={Math.max(0, Math.min(slot.width, room - SLOT_GAP))}
                      height={STRIP_HEIGHT}
                      scale={slot.scale}
                      style={[styles.slot, { left: left + SLOT_GAP / 2 }]}
                    />
                  ))
                : ticks.map(({ offset, kind }) => (
                    <View
                      key={offset}
                      pointerEvents="none"
                      style={[styles.tick, tickStyles[kind], { left: stripWidth / 2 + offset * PX_PER_FRAME - 1 }]}
                    />
                  ))}
              <View pointerEvents="none" style={[styles.marker, slot && styles.markerOnFrames, { left: stripWidth / 2 - 1.5, backgroundColor: accent }]} />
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
            <Glass radius={STEP / 2} overPhoto />
            <Ionicons name="caret-forward" size={16} color="#fff" />
          </PressableScale>
        </View>
      </View>
    </View>
  );
}

/** Play and pause, in the middle of the video: a large round of glass, coming and going with the other controls. */
export function VideoPlayButton({
  player,
  onActivity,
}: {
  player: VideoPlayer;
  /** As for VideoControls. */
  onActivity?: (held: boolean) => void;
}) {
  const [playing, setPlaying] = useState(() => player.playing);
  const [loading, setLoading] = useState(() => player.status === 'loading');
  useEffect(() => {
    const subscriptions = [
      player.addListener('playingChange', ({ isPlaying }) => setPlaying(isPlaying)),
      player.addListener('statusChange', ({ status }) => setLoading(status === 'loading')),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.remove();
    };
  }, [player]);
  return (
    <PressableScale
      style={styles.play}
      scaleTo={0.88}
      onPress={() => {
        onActivity?.(false);
        haptic('tap');
        if (player.playing) {
          player.pause();
          return;
        }
        if (atEnd(player.currentTime, player.duration)) player.replay();
        player.play();
      }}
      accessibilityRole="button"
      accessibilityLabel={playing ? 'Pause' : 'Play'}
    >
      <Glass radius={PLAY / 2} overPhoto />
      {loading ? (
        <ActivityIndicator color="#fff" />
      ) : (
        <Ionicons name={playing ? 'pause' : 'play'} size={32} color="#fff" style={playing ? undefined : styles.playNudge} />
      )}
    </PressableScale>
  );
}

/** Sound on and off, a round of glass at the top across from the way out. */
export function VideoMuteButton({ player, onActivity }: { player: VideoPlayer; onActivity?: (held: boolean) => void }) {
  const [muted, setMuted] = useState(() => player.muted);
  useEffect(() => {
    const subscription = player.addListener('mutedChange', ({ muted: now }) => setMuted(now));
    return () => subscription.remove();
  }, [player]);
  return (
    <GlassButton
      icon={muted ? 'volume-mute' : 'volume-high'}
      label={muted ? 'Turn sound on' : 'Mute'}
      overPhoto
      onPress={() => {
        onActivity?.(false);
        haptic('tap');
        player.muted = !player.muted;
        setMuted(player.muted);
      }}
    />
  );
}

const PLAY = 72;
const STEP = 40;
const ROW_HEIGHT = 40;
const STRIP_HEIGHT = 44;

const styles = StyleSheet.create({
  controls: { height: VIDEO_CONTROLS_HEIGHT, justifyContent: 'space-between' },
  seekRow: { height: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center' },
  framesRow: { height: STRIP_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  play: {
    width: PLAY,
    height: PLAY,
    borderRadius: PLAY / 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The play triangle's weight sits left of its box: a nudge centres it by eye.
  playNudge: { marginLeft: 4 },
  time: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: fontSize.xs,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    // With nothing behind it, over whatever the video is showing.
    textShadowColor: 'rgba(0,0,0,0.7)',
    textShadowRadius: 6,
  },
  timeNow: { minWidth: 58 },
  timeTotal: { minWidth: 34, textAlign: 'right' },
  seekArea: { flex: 1, height: ROW_HEIGHT, justifyContent: 'center', marginHorizontal: spacing.sm },
  track: { height: 3, borderRadius: 1.5, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.34)' },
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
  stepButton: {
    width: STEP,
    height: STEP,
    borderRadius: STEP / 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  strip: {
    flex: 1,
    height: STRIP_HEIGHT,
    borderRadius: 14,
    overflow: 'hidden',
  },
  tick: { position: 'absolute', width: 2, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.35)' },
  slot: { position: 'absolute', top: 0, borderRadius: 2, opacity: 0.9 },
  marker: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 3,
    borderRadius: 1.5,
    backgroundColor: dark.accent,
  },
  // Over pictures the marker needs an edge to stand out from them.
  markerOnFrames: {
    width: 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0,0,0,0.5)',
  },
  preview: {
    position: 'absolute',
    padding: PREVIEW_PAD,
    alignItems: 'center',
    borderRadius: radius.md,
    backgroundColor: dark.glassDeep,
    borderWidth: PREVIEW_BORDER,
    borderColor: 'rgba(255,255,255,0.18)',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 10,
  },
  previewFrame: { borderRadius: radius.md - PREVIEW_PAD, backgroundColor: '#000' },
  previewTime: {
    marginTop: 3,
    marginBottom: 1,
    color: '#fff',
    fontSize: fontSize.xs,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});

/** Each mark centred down the strip: a second's tallest, every fifth frame next. */
const tickStyles = StyleSheet.create({
  second: { height: 18, top: (STRIP_HEIGHT - 18) / 2, backgroundColor: 'rgba(255,255,255,0.8)' },
  fifth: { height: 12, top: (STRIP_HEIGHT - 12) / 2, backgroundColor: 'rgba(255,255,255,0.5)' },
  frame: { height: 6, top: (STRIP_HEIGHT - 6) / 2 },
});
