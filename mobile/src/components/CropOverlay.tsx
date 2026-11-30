import { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { dragCrop, type Handle, type Rect } from '../lib/cropMath';
import { radius } from '../lib/theme';

/**
 * The editor's crop box: the dimmed surround, the frame, and its handles.
 *
 * Runs on the UI thread. A drag moves the box under the finger without going
 * through React at all, and tells the editor where it ended up once the
 * finger lifts. A change from the editor (Rotate, a preset, Reset) eases the
 * box to its new place.
 */

const HIT = 22;
/** Smallest crop, as a share of the photo. */
const MIN_CROP = 0.06;
const EASE = { duration: 220, easing: Easing.out(Easing.cubic) };

interface Box {
  x: SharedValue<number>;
  y: SharedValue<number>;
  w: SharedValue<number>;
  h: SharedValue<number>;
  left: SharedValue<number>;
  top: SharedValue<number>;
  width: SharedValue<number>;
  height: SharedValue<number>;
  /** Width over height in the crop's fractions, or 0 for a free crop. */
  ratio: SharedValue<number>;
  dragging: SharedValue<number>;
  start: SharedValue<Rect>;
}

function useDrag(handle: Handle, box: Box, onCommit: (rect: Rect) => void) {
  return useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onBegin(() => {
          box.start.value = { x: box.x.value, y: box.y.value, w: box.w.value, h: box.h.value };
          box.dragging.value = 1;
        })
        .onUpdate((event) => {
          const next = dragCrop(
            box.start.value,
            handle,
            event.translationX / box.width.value,
            event.translationY / box.height.value,
            box.ratio.value > 0 ? box.ratio.value : null,
            MIN_CROP,
          );
          box.x.value = next.x;
          box.y.value = next.y;
          box.w.value = next.w;
          box.h.value = next.h;
        })
        .onFinalize(() => {
          box.dragging.value = 0;
          runOnJS(onCommit)({ x: box.x.value, y: box.y.value, w: box.w.value, h: box.h.value });
        }),
    [handle, box, onCommit],
  );
}

function CornerHandle({ corner, box, onCommit }: { corner: 'tl' | 'tr' | 'bl' | 'br'; box: Box; onCommit: (rect: Rect) => void }) {
  const gesture = useDrag(corner, box, onCommit);
  const left = corner.includes('l');
  const top = corner.includes('t');
  const style = useAnimatedStyle(() => ({
    left: box.left.value + (left ? box.x.value : box.x.value + box.w.value) * box.width.value - HIT,
    top: box.top.value + (top ? box.y.value : box.y.value + box.h.value) * box.height.value - HIT,
    transform: [{ scale: withTiming(box.dragging.value ? 1.15 : 1, { duration: 120 }) }],
  }));
  return (
    <GestureDetector gesture={gesture}>
      <Reanimated.View style={[styles.handle, style]}>
        <View style={styles.cornerMark} />
      </Reanimated.View>
    </GestureDetector>
  );
}

function SideHandle({ side, box, onCommit }: { side: 'l' | 'r' | 't' | 'b'; box: Box; onCommit: (rect: Rect) => void }) {
  const gesture = useDrag(side, box, onCommit);
  const vertical = side === 'l' || side === 'r';
  const style = useAnimatedStyle(() => {
    const x = side === 'l' ? box.x.value : side === 'r' ? box.x.value + box.w.value : box.x.value + box.w.value / 2;
    const y = side === 't' ? box.y.value : side === 'b' ? box.y.value + box.h.value : box.y.value + box.h.value / 2;
    return {
      left: box.left.value + x * box.width.value - HIT,
      top: box.top.value + y * box.height.value - HIT,
    };
  });
  return (
    <GestureDetector gesture={gesture}>
      <Reanimated.View style={[styles.handle, style]}>
        <View style={vertical ? styles.sideMarkTall : styles.sideMarkWide} />
      </Reanimated.View>
    </GestureDetector>
  );
}

export function CropOverlay({
  fit,
  crop,
  ratio,
  onCommit,
}: {
  /** Where the photo sits on screen. */
  fit: { left: number; top: number; width: number; height: number };
  crop: Rect;
  /** Width over height in the crop's fractions, or null for a free crop. */
  ratio: number | null;
  /** Where a drag left the crop. */
  onCommit: (rect: Rect) => void;
}) {
  const x = useSharedValue(crop.x);
  const y = useSharedValue(crop.y);
  const w = useSharedValue(crop.w);
  const h = useSharedValue(crop.h);
  const left = useSharedValue(fit.left);
  const top = useSharedValue(fit.top);
  const width = useSharedValue(fit.width);
  const height = useSharedValue(fit.height);
  const ratioValue = useSharedValue(ratio ?? 0);
  const dragging = useSharedValue(0);
  const start = useSharedValue<Rect>(crop);

  const box = useMemo<Box>(
    () => ({ x, y, w, h, left, top, width, height, ratio: ratioValue, dragging, start }),
    [x, y, w, h, left, top, width, height, ratioValue, dragging, start],
  );

  useEffect(() => {
    left.value = fit.left;
    top.value = fit.top;
    width.value = fit.width;
    height.value = fit.height;
  }, [fit, left, top, width, height]);

  useEffect(() => {
    ratioValue.value = ratio ?? 0;
  }, [ratio, ratioValue]);

  // From the editor: ease there. (After a drag this is where the box already is.)
  useEffect(() => {
    x.value = withTiming(crop.x, EASE);
    y.value = withTiming(crop.y, EASE);
    w.value = withTiming(crop.w, EASE);
    h.value = withTiming(crop.h, EASE);
  }, [crop, x, y, w, h]);

  const move = useDrag('move', box, onCommit);

  const frameStyle = useAnimatedStyle(() => ({
    left: left.value + x.value * width.value,
    top: top.value + y.value * height.value,
    width: w.value * width.value,
    height: h.value * height.value,
  }));
  const gridStyle = useAnimatedStyle(() => ({ opacity: withTiming(dragging.value, { duration: 150 }) }));
  const shadeTop = useAnimatedStyle(() => ({
    left: left.value,
    top: top.value,
    width: width.value,
    height: y.value * height.value,
  }));
  const shadeBottom = useAnimatedStyle(() => ({
    left: left.value,
    top: top.value + (y.value + h.value) * height.value,
    width: width.value,
    height: (1 - y.value - h.value) * height.value,
  }));
  const shadeLeft = useAnimatedStyle(() => ({
    left: left.value,
    top: top.value + y.value * height.value,
    width: x.value * width.value,
    height: h.value * height.value,
  }));
  const shadeRight = useAnimatedStyle(() => ({
    left: left.value + (x.value + w.value) * width.value,
    top: top.value + y.value * height.value,
    width: (1 - x.value - w.value) * width.value,
    height: h.value * height.value,
  }));

  return (
    <>
      <Reanimated.View pointerEvents="none" style={[styles.shade, shadeTop]} />
      <Reanimated.View pointerEvents="none" style={[styles.shade, shadeBottom]} />
      <Reanimated.View pointerEvents="none" style={[styles.shade, shadeLeft]} />
      <Reanimated.View pointerEvents="none" style={[styles.shade, shadeRight]} />

      <GestureDetector gesture={move}>
        <Reanimated.View style={[styles.frame, frameStyle]}>
          {/* Thirds, while dragging. */}
          <Reanimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, gridStyle]}>
            <View style={[styles.gridLine, { left: '33.33%', top: 0, bottom: 0, width: 1 }]} />
            <View style={[styles.gridLine, { left: '66.66%', top: 0, bottom: 0, width: 1 }]} />
            <View style={[styles.gridLine, { top: '33.33%', left: 0, right: 0, height: 1 }]} />
            <View style={[styles.gridLine, { top: '66.66%', left: 0, right: 0, height: 1 }]} />
          </Reanimated.View>
        </Reanimated.View>
      </GestureDetector>

      {(['tl', 'tr', 'bl', 'br'] as const).map((corner) => (
        <CornerHandle key={corner} corner={corner} box={box} onCommit={onCommit} />
      ))}
      {ratio === null &&
        (['l', 'r', 't', 'b'] as const).map((side) => (
          <SideHandle key={side} side={side} box={box} onCommit={onCommit} />
        ))}
    </>
  );
}

const styles = StyleSheet.create({
  shade: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.6)' },
  frame: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(255,255,255,0.9)' },
  gridLine: { position: 'absolute', backgroundColor: 'rgba(255,255,255,0.45)' },
  handle: {
    position: 'absolute',
    width: HIT * 2,
    height: HIT * 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cornerMark: { width: 16, height: 16, borderRadius: radius.full, backgroundColor: '#fff' },
  sideMarkTall: { width: 4, height: 22, borderRadius: radius.full, backgroundColor: '#fff' },
  sideMarkWide: { width: 22, height: 4, borderRadius: radius.full, backgroundColor: '#fff' },
});
