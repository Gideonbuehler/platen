import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';

/**
 * A fast-scroll handle on the right edge of a photo grid.
 *
 * It appears while the grid scrolls and fades out a moment after it stops.
 * Dragging it jumps the grid to the same fraction of its length and shows the
 * date under the handle, the way the Photos apps do. The grid knows where
 * every row is (fixed-height rows), so a drag lands exactly, with no
 * measuring pass.
 */

const HANDLE_HEIGHT = 44;
const HIDE_AFTER_MS = 1500;
const EDGE = 4;

export function GridScrubber({
  bottomInset = 0,
  subscribe,
  maxOffset,
  labelAt,
  onScrub,
}: {
  /** Calls the listener with the grid's scroll position on every scroll event. */
  subscribe: (listener: (offset: number) => void) => () => void;
  /** How far the grid can scroll: content height minus viewport height. */
  maxOffset: number;
  /** The date shown in the bubble for a scroll position. */
  labelAt: (offset: number) => string;
  onScrub: (offset: number) => void;
  /** Keeps the track above a floating tab bar. */
  bottomInset?: number;
}) {
  const { palette } = useSession();
  const styles = makeStyles(palette);

  const [scrollOffset, setScrollOffset] = useState(0);
  // Bumped on every scroll event, to show the handle and restart its fade.
  const [scrolling, setScrolling] = useState(0);
  useEffect(
    () =>
      subscribe((offset) => {
        setScrollOffset(offset);
        setScrolling((count) => count + 1);
      }),
    [subscribe],
  );

  const [trackHeight, setTrackHeight] = useState(0);
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  // Touchable only while shown, so the hidden strip never eats taps meant for
  // the right-hand column of photos.
  const [visible, setVisible] = useState(false);
  const opacity = useRef(new Animated.Value(0)).current;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dragging = dragOffset !== null;
  const offset = dragOffset ?? scrollOffset;
  const travel = Math.max(1, trackHeight - HANDLE_HEIGHT);
  const fraction = maxOffset > 0 ? Math.min(1, Math.max(0, offset / maxOffset)) : 0;
  const handleTop = fraction * travel;

  // Show on scroll or drag, fade out once both have stopped.
  useEffect(() => {
    if (scrolling === 0 && !dragging) return;
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setVisible(true);
    Animated.timing(opacity, { toValue: 1, duration: 120, useNativeDriver: true }).start();
    if (!dragging) {
      hideTimer.current = setTimeout(() => {
        Animated.timing(opacity, { toValue: 0, duration: 300, useNativeDriver: true }).start(
          ({ finished }) => {
            if (finished) setVisible(false);
          },
        );
      }, HIDE_AFTER_MS);
    }
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [scrolling, dragging, opacity]);

  const scrubTo = (y: number) => {
    const next = Math.min(1, Math.max(0, (y - HANDLE_HEIGHT / 2) / travel)) * maxOffset;
    setDragOffset(next);
    onScrub(next);
  };

  const pan = Gesture.Pan()
    .runOnJS(true)
    // Start on touch, not after a few points of movement: grabbing the handle
    // should not scroll the grid underneath first.
    .minDistance(0)
    .onBegin((event) => scrubTo(event.y))
    .onUpdate((event) => scrubTo(event.y))
    .onFinalize(() => setDragOffset(null));

  const label = dragging ? labelAt(offset) : '';

  return (
    <Animated.View
      style={[styles.track, { opacity, bottom: spacing.sm + bottomInset }]}
      onLayout={(event) => setTrackHeight(event.nativeEvent.layout.height)}
      pointerEvents="box-none"
    >
      {dragging && label.length > 0 && (
        <View style={[styles.bubble, { top: Math.max(0, handleTop + HANDLE_HEIGHT / 2 - 18) }]}>
          <Text style={styles.bubbleText} numberOfLines={1}>
            {label}
          </Text>
        </View>
      )}

      <GestureDetector gesture={pan}>
        {/* The whole strip is the touch target, so the handle need not be hit exactly. */}
        <View
          style={styles.hitArea}
          collapsable={false}
          pointerEvents={visible ? 'auto' : 'none'}
        >
          <View
            style={[styles.handle, dragging && styles.handleActive, { top: handleTop }]}
            accessibilityRole="adjustable"
            accessibilityLabel="Scroll through photos by date"
          />
        </View>
      </GestureDetector>
    </Animated.View>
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
      width: 8,
      height: HANDLE_HEIGHT,
      borderRadius: radius.full,
      backgroundColor: p.textSecondary,
      opacity: 0.85,
    },
    handleActive: {
      width: 12,
      backgroundColor: p.accent,
      opacity: 1,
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
