import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  runOnJS,
  scrollTo,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated';
import { duration, easeOut } from '../lib/motion';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';

/**
 * A fast-scroll handle on the right edge of a photo grid.
 *
 * It appears while the grid scrolls and fades out a moment after it stops.
 * Dragging it jumps the grid to the same fraction of its length and shows the
 * date under the handle, the way the Photos apps do.
 *
 * Everything under the finger runs on the UI thread: the handle and the
 * grid's scroll position follow the drag even while the app is busy laying
 * out the photos it has jumped to, which is what made it lag before. Only the
 * date in the bubble comes from React, a few times a second.
 */

const HANDLE_HEIGHT = 44;
const HIDE_AFTER_MS = 1500;
const EDGE = 4;
/** How often the date bubble is updated while dragging. */
const LABEL_EVERY_MS = 70;

export function GridScrubber({
  bottomInset = 0,
  scrollY,
  maxOffset,
  labelAt,
  listRef,
}: {
  /** The grid's scroll position. */
  scrollY: SharedValue<number>;
  /** How far the grid can scroll: content height minus viewport height. */
  maxOffset: number;
  /** The date shown in the bubble for a scroll position. */
  labelAt: (offset: number) => string;
  /** The grid's list, scrolled directly from the UI thread. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  listRef: AnimatedRef<any>;
  /** Keeps the track above a floating tab bar. */
  bottomInset?: number;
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
  const updateLabel = useCallback((offset: number) => setLabel(labelAt(offset)), [labelAt]);

  // Show while the grid scrolls; fade out a moment after it stops.
  useAnimatedReaction(
    () => scrollY.value,
    (now, before) => {
      if (before === null || now === before || dragging.value) return;
      if (!touchable.value) {
        touchable.value = 1;
        runOnJS(setInteractive)(true);
      }
      shown.value = withTiming(1, { duration: 120 }, () => {
        shown.value = withDelay(
          HIDE_AFTER_MS,
          withTiming(0, { duration: duration.base, easing: easeOut }, (finished) => {
            if (finished && !dragging.value) {
              touchable.value = 0;
              runOnJS(setInteractive)(false);
            }
          }),
        );
      });
    },
  );

  const pan = useMemo(() => {
    const scrub = (y: number) => {
      'worklet';
      const travel = Math.max(1, trackHeight.value - HANDLE_HEIGHT);
      const fraction = Math.min(1, Math.max(0, (y - HANDLE_HEIGHT / 2) / travel));
      const offset = fraction * max.value;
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
          dragging.value = 1;
          shown.value = withTiming(1, { duration: 120 });
          lastLabel.value = 0;
          scrub(event.y);
        })
        .onUpdate((event) => scrub(event.y))
        .onFinalize(() => {
          dragging.value = 0;
          runOnJS(setLabel)('');
          shown.value = withDelay(
            HIDE_AFTER_MS,
            withTiming(0, { duration: duration.base, easing: easeOut }, (finished) => {
              if (finished && !dragging.value) {
                touchable.value = 0;
                runOnJS(setInteractive)(false);
              }
            }),
          );
        })
    );
  }, [dragOffset, dragging, lastLabel, listRef, max, shown, touchable, trackHeight, updateLabel]);

  const trackStyle = useAnimatedStyle(() => ({ opacity: shown.value }));
  const handleTop = () => {
    'worklet';
    const travel = Math.max(1, trackHeight.value - HANDLE_HEIGHT);
    const offset = dragging.value ? dragOffset.value : scrollY.value;
    const fraction = max.value > 0 ? Math.min(1, Math.max(0, offset / max.value)) : 0;
    return fraction * travel;
  };
  const handleStyle = useAnimatedStyle(() => ({
    top: handleTop(),
    width: withTiming(dragging.value ? 12 : 8, { duration: duration.quick }),
    backgroundColor: dragging.value ? palette.accent : palette.textSecondary,
    opacity: dragging.value ? 1 : 0.85,
  }));
  const bubbleStyle = useAnimatedStyle(() => ({
    top: Math.max(0, handleTop() + HANDLE_HEIGHT / 2 - 18),
    opacity: dragging.value,
  }));

  return (
    <Reanimated.View
      style={[styles.track, { bottom: spacing.sm + bottomInset }, trackStyle]}
      onLayout={(event) => {
        trackHeight.value = event.nativeEvent.layout.height;
      }}
      pointerEvents="box-none"
    >
      {label.length > 0 && (
        <Reanimated.View style={[styles.bubble, bubbleStyle]} pointerEvents="none">
          <Text style={styles.bubbleText} numberOfLines={1}>
            {label}
          </Text>
        </Reanimated.View>
      )}

      <GestureDetector gesture={pan}>
        {/* The whole strip is the touch target, so the handle need not be hit exactly. */}
        <View style={styles.hitArea} collapsable={false} pointerEvents={interactive ? 'auto' : 'none'}>
          <Reanimated.View
            style={[styles.handle, handleStyle]}
            accessibilityRole="adjustable"
            accessibilityLabel="Scroll through photos by date"
          />
        </View>
      </GestureDetector>
    </Reanimated.View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    track: {
      position: 'absolute',
      top: spacing.sm,
      bottom: spacing.sm,
      right: 0,
      width: 120,
    },
    hitArea: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      right: 0,
      width: 36,
    },
    handle: {
      position: 'absolute',
      right: EDGE,
      height: HANDLE_HEIGHT,
      borderRadius: radius.full,
    },
    bubble: {
      position: 'absolute',
      right: 28,
      maxWidth: 200,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.md,
      backgroundColor: p.surfaceOverlay,
      borderWidth: 1,
      borderColor: p.borderDefault,
    },
    bubbleText: { fontSize: fontSize.sm, fontWeight: '600', color: p.textPrimary },
  });
