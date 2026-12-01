import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Reanimated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import {
  onViewerReady,
  onZoomJob,
  setHiddenTile,
  setOverlayOrigin,
  type Rect,
  type ZoomJob,
} from '../lib/zoomTransition';

/**
 * Draws the photo that moves between the grid and the viewer (see
 * src/lib/zoomTransition.ts): a black backdrop that fades in or out, and the
 * photo, cropped to its tile at one end and whole at the other.
 *
 * Opening is unhurried: long enough to see the photo travel. Closing is
 * quicker, since the person is done with the photo, and decelerates all the
 * way in so it settles into its tile rather than stopping at it.
 */

const OPEN_MS = 420;
const CLOSE_MS = 300;
/**
 * How long the full-screen photo waits for the viewer to draw its own sharp
 * copy before stepping aside anyway. Stepping aside sooner showed the viewer's
 * blurry placeholder for a moment, which is what read as "low resolution".
 */
const READY_TIMEOUT_MS = 1500;
const MOVE = Easing.bezier(0.3, 0, 0, 1);
const SETTLE = Easing.bezier(0.2, 0, 0, 1);
const FADE_MS = 160;

export function ZoomOverlay() {
  const [job, setJob] = useState<ZoomJob | null>(null);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const width = useSharedValue(0);
  const height = useSharedValue(0);
  const backdrop = useSharedValue(0);
  const photo = useSharedValue(0);
  const waiting = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const place = (rect: Rect) => {
      x.value = rect.x;
      y.value = rect.y;
      width.value = rect.width;
      height.value = rect.height;
    };
    const moveTo = (rect: Rect, duration: number, done?: () => void, easing = MOVE) => {
      const timing = { duration, easing };
      x.value = withTiming(rect.x, timing);
      y.value = withTiming(rect.y, timing);
      width.value = withTiming(rect.width, timing);
      height.value = withTiming(rect.height, timing, (finished) => {
        if (finished && done) runOnJS(done)();
      });
    };
    const finish = () => {
      setHiddenTile(null);
      setJob(null);
    };
    // The viewer is up and drawing: fade the moving photo away over it.
    const stepAside = () => {
      if (waiting.current) clearTimeout(waiting.current);
      waiting.current = null;
      photo.value = withTiming(0, { duration: FADE_MS }, (finished) => {
        if (finished) runOnJS(finish)();
      });
      backdrop.value = withTiming(0, { duration: FADE_MS });
    };

    const unsubscribeJobs = onZoomJob((next) => {
      if (waiting.current) clearTimeout(waiting.current);
      waiting.current = null;
      setJob(next);
      place(next.from);
      photo.value = 1;

      if (next.kind === 'open') {
        backdrop.value = 0;
        backdrop.value = withTiming(1, { duration: OPEN_MS, easing: MOVE });
        moveTo(next.to, OPEN_MS, () => {
          next.onExpanded();
          waiting.current = setTimeout(stepAside, READY_TIMEOUT_MS);
        });
        return;
      }

      backdrop.value = next.backdrop ?? 1;
      if (next.to) {
        backdrop.value = withTiming(0, { duration: CLOSE_MS, easing: SETTLE });
        moveTo(
          next.to,
          CLOSE_MS,
          () => {
            next.onDone();
            finish();
          },
          SETTLE,
        );
      } else {
        // Nowhere to land: the photo fades where it is.
        backdrop.value = withTiming(0, { duration: CLOSE_MS - 100 });
        photo.value = withTiming(0, { duration: CLOSE_MS - 100 }, (finished) => {
          if (finished) runOnJS(finish)();
        });
        next.onDone();
      }
    });
    const unsubscribeReady = onViewerReady(() => {
      if (waiting.current) stepAside();
    });
    return () => {
      unsubscribeJobs();
      unsubscribeReady();
      if (waiting.current) clearTimeout(waiting.current);
    };
  }, [x, y, width, height, backdrop, photo]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: backdrop.value }));
  const photoStyle = useAnimatedStyle(() => ({
    left: x.value,
    top: y.value,
    width: width.value,
    height: height.value,
    opacity: photo.value,
  }));

  // Always there, empty and untouchable when idle, so its position on screen
  // is known before the first photo moves (see setOverlayOrigin).
  const root = useRef<View>(null);
  const measure = useCallback(() => {
    root.current?.measureInWindow((x, y) => setOverlayOrigin({ x, y }));
  }, []);

  return (
    <View
      ref={root}
      style={StyleSheet.absoluteFill}
      pointerEvents={job ? 'auto' : 'none'}
      onLayout={measure}
      collapsable={false}
    >
      {job && (
        <>
          <Reanimated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdropStyle]} />
          <Reanimated.View style={[styles.photo, photoStyle]}>
            {/* The thumbnail is already in memory, so the photo never starts blank;
                the sharp version replaces it the moment it has loaded. */}
            <Image
              source={job.source}
              placeholder={job.kind === 'open' ? job.placeholder : undefined}
              placeholderContentFit="cover"
              style={styles.image}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={0}
            />
          </Reanimated.View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { backgroundColor: '#000' },
  photo: { position: 'absolute', overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
});
