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
  CLOSE_EASING,
  CLOSE_MS,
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
 * quicker (CLOSE_MS), since the person is done with the photo, and decelerates
 * all the way in so it settles into its tile rather than stopping at it.
 *
 * Nothing moves until the photo has actually been drawn. An image view loads
 * asynchronously even from memory, so starting at once left a frame or two
 * with the tile already hidden and no photo yet in its place: a flash.
 */

const OPEN_MS = 420;
/** The most a photo waits to be drawn before moving anyway. */
const DRAW_WAIT_MS = 150;
/**
 * How long the full-screen photo waits for the viewer to draw its own sharp
 * copy before stepping aside anyway. Stepping aside sooner showed the viewer's
 * blurry placeholder for a moment, which is what read as "low resolution".
 */
const READY_TIMEOUT_MS = 1500;
const MOVE = Easing.bezier(0.3, 0, 0, 1);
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
  const drawWait = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The job waiting for its photo to be drawn, and what starts it.
  const pending = useRef<ZoomJob | null>(null);
  const beginRef = useRef<(job: ZoomJob) => void>(() => {});

  useEffect(() => {
    const place = (rect: Rect) => {
      x.value = rect.x;
      y.value = rect.y;
      width.value = rect.width;
      height.value = rect.height;
    };
    const moveTo = (rect: Rect, duration: number, done: () => void, easing = MOVE) => {
      const timing = { duration, easing };
      x.value = withTiming(rect.x, timing);
      y.value = withTiming(rect.y, timing);
      width.value = withTiming(rect.width, timing);
      height.value = withTiming(rect.height, timing, (finished) => {
        if (finished) runOnJS(done)();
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

    // The photo is drawn (or did not need waiting for any longer): go.
    const begin = (next: ZoomJob) => {
      if (pending.current !== next) return;
      pending.current = null;
      if (drawWait.current) clearTimeout(drawWait.current);
      drawWait.current = null;
      photo.value = 1;

      if (next.kind === 'open') {
        // The tile empties in the same frame its photo appears above it.
        if (next.hideId) setHiddenTile(next.hideId);
        backdrop.value = withTiming(1, { duration: OPEN_MS, easing: MOVE });
        moveTo(next.to, OPEN_MS, () => {
          next.onExpanded();
          waiting.current = setTimeout(stepAside, READY_TIMEOUT_MS);
        });
        return;
      }

      // Closing draws no backdrop of its own: the viewer is still there under
      // the photo and fades its own, in step. Two dark layers at once, even
      // for a frame, read as the screen flashing darker.
      next.onShown();
      const done = () => {
        finish();
        next.onDone();
      };
      if (next.to) {
        moveTo(next.to, CLOSE_MS, done, CLOSE_EASING);
      } else {
        // Nowhere to land: the photo fades where it is.
        photo.value = withTiming(0, { duration: CLOSE_MS, easing: CLOSE_EASING }, (finished) => {
          if (finished) runOnJS(done)();
        });
      }
    };
    beginRef.current = begin;

    const unsubscribeJobs = onZoomJob((next) => {
      if (waiting.current) clearTimeout(waiting.current);
      if (drawWait.current) clearTimeout(drawWait.current);
      waiting.current = null;
      // Placed and invisible until its image has drawn (Image onLoad below).
      place(next.from);
      photo.value = 0;
      backdrop.value = 0;
      pending.current = next;
      setJob(next);
      drawWait.current = setTimeout(() => begin(next), DRAW_WAIT_MS);
    });
    const unsubscribeReady = onViewerReady(() => {
      if (waiting.current) stepAside();
    });
    return () => {
      unsubscribeJobs();
      unsubscribeReady();
      if (waiting.current) clearTimeout(waiting.current);
      if (drawWait.current) clearTimeout(drawWait.current);
    };
  }, [x, y, width, height, backdrop, photo]);

  const onDrawn = useCallback(() => {
    if (pending.current) beginRef.current(pending.current);
  }, []);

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
            {/* Opening starts from the tile's thumbnail, already in memory, so
                it can be drawn at once; the sharp version is laid over it and
                shows the moment it has loaded. Closing shows the viewer's own
                copy, likewise already loaded. */}
            <Image
              source={job.kind === 'open' ? (job.placeholder ?? job.source) : job.source}
              onLoad={onDrawn}
              style={styles.image}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={0}
            />
            {job.kind === 'open' && job.placeholder && (
              <Image
                source={job.source}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={0}
              />
            )}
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
