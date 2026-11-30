import { useCallback, useEffect, useState } from 'react';
import { Image, type ImageSource } from 'expo-image';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { clampScale, clampTranslate, DOUBLE_TAP_SCALE, zoomAbout } from '../lib/zoomMath';

/**
 * A full-screen photo you can zoom into.
 *
 * Pinch to zoom about your fingers, drag to look around once zoomed in, and
 * double-tap to zoom in on a spot or back out. A single tap is passed through
 * (the viewer uses it to show and hide its controls). Dragging only pans
 * while zoomed in, so at normal size a swipe still pages to the next photo;
 * the viewer also stops paging while `onZoomedChange` says it is zoomed.
 */
export function ZoomableImage({
  source,
  width,
  height,
  active,
  recyclingKey,
  onTap,
  onZoomedChange,
  onError,
  onLoad,
}: {
  source: ImageSource | undefined;
  width: number;
  height: number;
  /** False once the user has paged away: the zoom resets. */
  active: boolean;
  recyclingKey: string;
  onTap: () => void;
  onZoomedChange: (zoomed: boolean) => void;
  onError?: () => void;
  /** The image has been drawn. */
  onLoad?: () => void;
}) {
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startScale = useSharedValue(1);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const [zoomed, setZoomed] = useState(false);

  const report = useCallback(
    (next: boolean) => {
      setZoomed(next);
      onZoomedChange(next);
    },
    [onZoomedChange],
  );

  // Paging away resets, so coming back shows the whole photo again.
  useEffect(() => {
    if (active) return;
    scale.value = 1;
    x.value = 0;
    y.value = 0;
    setZoomed(false);
  }, [active, scale, x, y]);

  const pinch = Gesture.Pinch()
    .onStart(() => {
      startScale.value = scale.value;
      startX.value = x.value;
      startY.value = y.value;
    })
    .onUpdate((event) => {
      const next = clampScale(startScale.value * event.scale);
      x.value = zoomAbout(event.focalX - width / 2, startX.value, startScale.value, next);
      y.value = zoomAbout(event.focalY - height / 2, startY.value, startScale.value, next);
      scale.value = next;
    })
    .onEnd(() => {
      if (scale.value <= 1.02) {
        scale.value = withTiming(1);
        x.value = withTiming(0);
        y.value = withTiming(0);
        runOnJS(report)(false);
      } else {
        x.value = withTiming(clampTranslate(x.value, scale.value, width));
        y.value = withTiming(clampTranslate(y.value, scale.value, height));
        runOnJS(report)(true);
      }
    });

  const pan = Gesture.Pan()
    .enabled(zoomed)
    .averageTouches(true)
    .onStart(() => {
      startX.value = x.value;
      startY.value = y.value;
    })
    .onUpdate((event) => {
      x.value = clampTranslate(startX.value + event.translationX, scale.value, width);
      y.value = clampTranslate(startY.value + event.translationY, scale.value, height);
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((event, success) => {
      if (!success) return;
      if (scale.value > 1.02) {
        scale.value = withTiming(1);
        x.value = withTiming(0);
        y.value = withTiming(0);
        runOnJS(report)(false);
        return;
      }
      const to = DOUBLE_TAP_SCALE;
      x.value = withTiming(clampTranslate(zoomAbout(event.x - width / 2, 0, 1, to), to, width));
      y.value = withTiming(clampTranslate(zoomAbout(event.y - height / 2, 0, 1, to), to, height));
      scale.value = withTiming(to);
      runOnJS(report)(true);
    });

  const singleTap = Gesture.Tap().onEnd((_event, success) => {
    if (success) runOnJS(onTap)();
  });

  const gesture = Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(doubleTap, singleTap));

  const transform = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Reanimated.View style={{ width, height, overflow: 'hidden' }} collapsable={false}>
        <Reanimated.View style={[{ width, height }, transform]}>
          <Image
            source={source}
            onError={onError}
            onLoad={onLoad}
            style={{ width, height }}
            contentFit="contain"
            transition={140}
            cachePolicy="memory-disk"
            recyclingKey={recyclingKey}
          />
        </Reanimated.View>
      </Reanimated.View>
    </GestureDetector>
  );
}
