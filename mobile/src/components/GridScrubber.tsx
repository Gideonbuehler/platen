import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  runOnJS,
  scrollTo,
  cancelAnimation,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated';
import { duration, easeOut, springy } from '../lib/motion';
import { handleOffset, isCoasting, scrollForTouch } from '../lib/scrubber';
import { useSession } from '../lib/session';
import { fontSize, spacing } from '../lib/theme';
import { Glass } from './Glass';

/**
 * A fast-scroll handle on the right edge of a photo grid.
 *
 * It appears while the grid scrolls and fades out a moment after it stops.
 * It is a glass tab with the month on it. Dragging it jumps the grid to the
 * same fraction of its length and shows the date there instead.
 *
 * Everything under the finger runs on the UI thread: the handle and the
 * grid's scroll position follow the drag even while the app is busy laying
 * out the photos it has jumped to, which is what made it lag before. Only the
 * date on it comes from React, a few times a second.
 */

const HANDLE_HEIGHT = 40;
const PILL_HEIGHT = 34;
/** This close to the top it stays out of the way of the title and the buttons there. */
export const HIDDEN_ABOVE = 90;
const SHOW_MS = 90;
/** Still for this long, it has stopped. */
const STOPPED_MS = 120;
const HIDE_AFTER_MS = 1500;
/** How often the date on the handle is updated while dragging. */
const LABEL_EVERY_MS = 70;
/** How often the date pill at the top follows an ordinary scroll. */
const PILL_EVERY_MS = 90;

/** What a place in the grid is called: its day and where that was, and its month. */
export interface ScrubLabel {
  day: string;
  place: string;
  month: string;
}
export const NO_LABEL: ScrubLabel = { day: '', place: '', month: '' };

export function GridScrubber({
  bottomInset = 0,
  topInset = 0,
  hiddenAbove = HIDDEN_ABOVE,
  scrollY,
  maxOffset,
  labelAt,
  listRef,
  onScrub,
  commitScroll,
}: {
  /** The grid's scroll position. */
  scrollY: SharedValue<number>;
  /** How far the grid can scroll: content height minus viewport height. */
  maxOffset: number;
  /** What to call a scroll position. */
  labelAt: (offset: number) => ScrubLabel;
  /** The grid's list, scrolled directly from the UI thread. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  listRef: AnimatedRef<any>;
  /** Keeps the track above a floating tab bar. */
  bottomInset?: number;
  /** Keeps it below the status bar, where the grid scrolls under that. */
  topInset?: number;
  /** Not shown while the grid is scrolled less than this. */
  hiddenAbove?: number;
  /**
   * Where a drag is now, a few times a second, and once more when the finger
   * lifts (`settled`): the grid fetches the photos there ahead of drawing them.
   */
  onScrub?: (offset: number, settled: boolean) => void;
  /**
   * Scrolls the grid through its own list rather than from the UI thread,
   * which also stops a fling still under way. Without it, a fling the grid
   * was still coasting on when the handle was grabbed carried on underneath
   * the drag and pulled the grid back to where it was when the finger lifted.
   */
  commitScroll?: (offset: number) => void;
}) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  const max = useSharedValue(maxOffset);
  useEffect(() => {
    max.value = maxOffset;
  }, [maxOffset, max]);

  const trackHeight = useSharedValue(0);
  const dragging = useSharedValue(0);
  const dragOffset = useSharedValue(0);
  const shown = useSharedValue(0);
  const lastLabel = useSharedValue(0);

  // Touchable only while shown, so the hidden strip never eats taps meant for
  // the right-hand column of photos.
  const [interactive, setInteractive] = useState(false);
  const touchable = useSharedValue(0);
  const [label, setLabel] = useState('');
  const updateLabel = useCallback(
    (offset: number) => {
      setLabel(labelAt(offset).day);
      onScrub?.(offset, false);
    },
    [labelAt, onScrub],
  );
  const settle = useCallback(
    (offset: number) => {
      // Where the finger let go, for good: a fling still running would take it back.
      commitScroll?.(offset);
      onScrub?.(offset, true);
    },
    [onScrub, commitScroll],
  );
  // Grabbed while the grid was still coasting: stop the coast, at wherever the
  // handle has got to by now (the offset is read as this runs, not as it was asked for).
  const stopCoasting = useCallback(() => commitScroll?.(dragOffset.value), [commitScroll, dragOffset]);
  // When the grid last moved by itself: a finger, or a fling coasting on.
  const lastListMove = useSharedValue(0);

  // The date at the top of the grid, in a pill while it scrolls.
  const [pill, setPill] = useState(NO_LABEL);
  const lastPill = useSharedValue(0);
  const updatePill = useCallback(
    (offset: number) =>
      setPill((current) => {
        const next = labelAt(offset);
        return next.day === current.day && next.place === current.place && next.month === current.month ? current : next;
      }),
    [labelAt],
  );

  // Show while the grid scrolls; fade out a moment after it stops. Each fade
  // is set off once: restarted on every frame of a scroll, as it was, it
  // never got past its slow start, and showed only as the grid came to rest.
  const showing = useSharedValue(0);
  const rest = useSharedValue(0);
  const { show, hide, hideLater } = useMemo(() => {
    const show = () => {
      'worklet';
      if (showing.value) return;
      showing.value = 1;
      shown.value = withTiming(1, { duration: SHOW_MS });
      if (!touchable.value) {
        touchable.value = 1;
        runOnJS(setInteractive)(true);
      }
    };
    const hide = (ms: number) => {
      'worklet';
      if (!showing.value) return;
      showing.value = 0;
      shown.value = withTiming(0, { duration: ms, easing: easeOut }, (finished) => {
        if (!finished || showing.value) return;
        touchable.value = 0;
        runOnJS(setInteractive)(false);
      });
    };
    const hideLater = () => {
      'worklet';
      rest.value = 0;
      rest.value = withDelay(
        HIDE_AFTER_MS,
        withTiming(1, { duration: 1 }, (finished) => {
          if (finished && !dragging.value) hide(duration.base);
        }),
      );
    };
    return { show, hide, hideLater };
  }, [showing, shown, touchable, rest, dragging]);

  useAnimatedReaction(
    () => scrollY.value,
    (now, before) => {
      if (before === null || now === before || dragging.value) return;
      const at = Date.now();
      lastListMove.value = at;
      if (now < hiddenAbove) {
        hide(120);
        return;
      }
      show();
      if (at - lastPill.value > PILL_EVERY_MS) {
        lastPill.value = at;
        runOnJS(updatePill)(now);
      }
      rest.value = 0;
      rest.value = withDelay(
        STOPPED_MS,
        withTiming(1, { duration: 1 }, (finished) => {
          if (!finished) return;
          // Settled: the pill shows exactly where it stopped, not the last
          // date it happened to be told.
          runOnJS(updatePill)(scrollY.value);
          hideLater();
        }),
      );
    },
  );

  const pan = useMemo(() => {
    const scrub = (y: number) => {
      'worklet';
      const offset = scrollForTouch(y, trackHeight.value, HANDLE_HEIGHT, max.value);
      dragOffset.value = offset;
      scrollTo(listRef, 0, offset, false);
      const now = Date.now();
      if (now - lastLabel.value > LABEL_EVERY_MS) {
        lastLabel.value = now;
        runOnJS(updateLabel)(offset);
      }
    };
    return (
      Gesture.Pan()
        // Start on touch, not after a few points of movement: grabbing the
        // handle should not scroll the grid underneath first.
        .minDistance(0)
        .onBegin((event) => {
          const coasting = isCoasting(lastListMove.value, Date.now());
          dragging.value = 1;
          cancelAnimation(rest);
          show();
          lastLabel.value = 0;
          scrub(event.y);
          // Scrolling from here does not stop a fling (React Native's own
          // scroll does), and a fling keeps setting the grid's position
          // every frame, undoing each step of the drag.
          if (coasting) runOnJS(stopCoasting)();
        })
        .onUpdate((event) => scrub(event.y))
        .onFinalize(() => {
          dragging.value = 0;
          runOnJS(settle)(dragOffset.value);
          runOnJS(setLabel)('');
          if (dragOffset.value < hiddenAbove) hide(duration.base);
          else hideLater();
        })
    );
  }, [dragOffset, dragging, hiddenAbove, lastLabel, lastListMove, listRef, max, rest, show, hide, hideLater, trackHeight, updateLabel, settle, stopCoasting]);

  const trackStyle = useAnimatedStyle(() => ({ opacity: shown.value }));
  // Every shared value is read right here, not in a helper: that is how
  // Reanimated knows to redraw these styles as the grid scrolls.
  const handleStyle = useAnimatedStyle(() => {
    const held = dragging.value === 1;
    return {
      // Moved, not laid out: a change of layout reaches the screen after the scroll it goes with.
      transform: [
        {
          translateY: handleOffset(trackHeight.value, HANDLE_HEIGHT, held ? dragOffset.value : scrollY.value, max.value),
        },
        { scale: withTiming(held ? 1.08 : 1, springy) },
      ],
    };
  });

  // Hidden while the handle is held, which names the date then.
  const pillStyle = useAnimatedStyle(() => ({ opacity: shown.value * (1 - dragging.value) }));

  return (
    <>
      {pill.day.length > 0 && (
        <Reanimated.View style={[styles.pillWrap, { top: topInset + spacing.sm }, pillStyle]} pointerEvents="none">
          <Glass radius={PILL_HEIGHT / 2} />
          <Text style={styles.pillText} numberOfLines={1}>
            {pill.day}
            {pill.place ? <Text style={styles.pillPlace}>{`  ${pill.place}`}</Text> : null}
          </Text>
        </Reanimated.View>
      )}
      <Reanimated.View
        style={[styles.track, { top: topInset + spacing.sm, bottom: spacing.sm + bottomInset }, trackStyle]}
        onLayout={(event) => {
          trackHeight.value = event.nativeEvent.layout.height;
        }}
        pointerEvents="box-none"
      >
        <Reanimated.View style={[styles.handle, handleStyle]} pointerEvents="none">
          <Glass radius={HANDLE_HEIGHT / 2} />
          {(label || pill.month).length > 0 && (
            <Text style={styles.handleText} numberOfLines={1}>
              {label || pill.month}
            </Text>
          )}
          <Ionicons name="chevron-expand" size={16} color={palette.accentText} />
        </Reanimated.View>

        <GestureDetector gesture={pan}>
          {/* The whole strip is the touch target, so the handle need not be hit exactly. */}
          <View
            style={styles.hitArea}
            collapsable={false}
            pointerEvents={interactive ? 'auto' : 'none'}
            accessibilityRole="adjustable"
            accessibilityLabel="Scroll through photos by date"
          />
        </GestureDetector>
      </Reanimated.View>
    </>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    track: {
      position: 'absolute',
      right: 0,
      width: 240,
    },
    hitArea: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      right: 0,
      width: 48,
    },
    handle: {
      position: 'absolute',
      top: 0,
      right: -HANDLE_HEIGHT / 2,
      height: HANDLE_HEIGHT,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingLeft: 14,
      paddingRight: HANDLE_HEIGHT / 2 + 8,
      borderRadius: HANDLE_HEIGHT / 2,
      overflow: 'hidden',
    },
    handleText: { fontSize: fontSize.xs + 1, fontWeight: '600', color: p.textPrimary },
    pillWrap: {
      position: 'absolute',
      left: spacing.md,
      maxWidth: '75%',
      height: PILL_HEIGHT,
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
      borderRadius: PILL_HEIGHT / 2,
      overflow: 'hidden',
    },
    pillText: { fontSize: fontSize.sm + 1, fontWeight: '600', color: p.textPrimary },
    pillPlace: { fontWeight: '400', color: p.textSecondary },
  });
