import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image, type ImageSource } from 'expo-image';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { clampScale, clampTranslate, DOUBLE_TAP_SCALE, zoomAbout } from '../lib/zoomMath';
import { fitRect } from '../lib/flightMath';
import { imageCache } from '../lib/unlocks';
import { useViewerSwipe, type DismissHandlers, type InfoHandlers } from './viewerSwipe';
import { PhotoBlur } from './PhotoBlur';
import { HOLD_MS, useHoldGesture } from './holdGesture';

/** Further than this is not a tap. */
const TAP_SLOP = 10;

export { INFO_SPRING, type CloseLaunch, type DismissHandlers, type InfoHandlers } from './viewerSwipe';

/**
 * A full-screen photo you can zoom into.
 *
 * Pinch to zoom about your fingers, drag to look around once zoomed in, and
 * double-tap to zoom in on a spot or back out. A single tap is passed through
 * (the viewer uses it to show and hide its controls). Dragging only pans
 * while zoomed in, so at normal size a swipe still pages to the next photo;
 * the viewer also stops paging while `onZoomedChange` says it is zoomed.
 *
 * With `onHold`, pressing and holding is reported too (a motion photo plays
 * its clip), alongside all of the above rather than in place of any of it.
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
  placeholder,
  blur,
  aspect = 1,
  dismiss,
  info,
  onHold,
  behind,
  photoOpacity,
}: {
  source: ImageSource | undefined;
  width: number;
  height: number;
  /** False once the user has paged away: the zoom resets. */
  active: boolean;
  recyclingKey: string;
  /** Where, on the photo at its normal size. */
  onTap: (x: number, y: number) => void;
  onZoomedChange: (zoomed: boolean) => void;
  onError?: () => void;
  /** The image has been drawn. */
  onLoad?: () => void;
  /** Shown until `source` has loaded: the grid's thumbnail, already in memory. */
  placeholder?: ImageSource;
  /**
   * The photo's blurred colours (its ThumbHash), under it until `source` has
   * drawn: what shows when the photo is opened before even its thumbnail has
   * loaded.
   */
  blur?: ImageSource;
  /** Width over height of the photo, to know where it sits when closed by a swipe. */
  aspect?: number;
  /** Swipe down to close; off when not given. */
  dismiss?: DismissHandlers;
  /** Swipe up for the info panel, and down to put it away; off when not given. */
  info?: InfoHandlers;
  /** Press and hold, as it starts and ends; off when not given. */
  onHold?: (holding: boolean) => void;
  /** Drawn under the photo, zoomed and moved with it. */
  behind?: ReactNode;
  /** The photo's opacity, to show what is behind it. */
  photoOpacity?: SharedValue<number>;
}) {
  // Once the photo has drawn, the blur under it goes: nothing of it can then
  // show round a photo whose stored shape is a pixel out.
  const [drawnFor, setDrawnFor] = useState<string | null>(null);
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startScale = useSharedValue(1);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  // Pan keeps its own starting point: it runs alongside a pinch, and sharing
  // the pinch's would move the photo by two formulas at once (a lurch, then a
  // shake, on a second pinch of a zoomed photo).
  const panStartX = useSharedValue(0);
  const panStartY = useSharedValue(0);
  const pinching = useSharedValue(false);
  const [zoomed, setZoomed] = useState(false);
  const zoomedRef = useRef(false);
  zoomedRef.current = zoomed;
  const onZoomedChangeRef = useRef(onZoomedChange);
  onZoomedChangeRef.current = onZoomedChange;

  const report = useCallback(
    (next: boolean) => {
      setZoomed(next);
      onZoomedChange(next);
    },
    [onZoomedChange],
  );

  // Paging away resets, so coming back shows the whole photo again. The screen
  // is told too: it turns paging off while a photo is zoomed, and leaving a
  // zoomed photo by a jump or a delete would otherwise leave the pager stuck.
  useEffect(() => {
    if (active) return;
    scale.value = 1;
    x.value = 0;
    y.value = 0;
    if (zoomedRef.current) {
      setZoomed(false);
      onZoomedChangeRef.current(false);
    }
  }, [active, scale, x, y]);

  // A zoomed page that goes away (deleted, or the list changed) unzooms the screen.
  useEffect(
    () => () => {
      if (zoomedRef.current) onZoomedChangeRef.current(false);
    },
    [],
  );

  const pinch = Gesture.Pinch()
    .onStart(() => {
      cancelAnimation(scale);
      cancelAnimation(x);
      cancelAnimation(y);
      pinching.value = true;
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
    })
    .onFinalize(() => {
      pinching.value = false;
    });

  const pan = Gesture.Pan()
    .enabled(zoomed)
    .averageTouches(true)
    .onStart(() => {
      cancelAnimation(x);
      cancelAnimation(y);
      panStartX.value = x.value;
      panStartY.value = y.value;
    })
    .onUpdate((event) => {
      // While two fingers pinch, the pinch moves the photo; the pan only keeps
      // its starting point in step, so it carries on from there afterwards.
      if (pinching.value) {
        panStartX.value = x.value - event.translationX;
        panStartY.value = y.value - event.translationY;
        return;
      }
      x.value = clampTranslate(panStartX.value + event.translationX, scale.value, width);
      y.value = clampTranslate(panStartY.value + event.translationY, scale.value, height);
    });

  // The single tap waits for this one to fail, so its window is the delay on
  // every tap that shows or hides the controls: 500 ms by default, which feels
  // like lag. 250 ms is about what the system's own photo viewers allow.
  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDelay(250)
    .maxDistance(TAP_SLOP)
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

  // A press long enough to be a hold is not also a tap when it lifts.
  const singleTap = Gesture.Tap()
    .maxDuration(onHold ? HOLD_MS : 500)
    // Without this a quick swipe down was a tap as well, and brought the
    // controls back over the grid as the photo closed.
    .maxDistance(TAP_SLOP)
    .onEnd((event, success) => {
      if (success) runOnJS(onTap)(event.x, event.y);
    });

  const hold = useHoldGesture(onHold);

  // Only at normal size: zoomed in, a drag looks around the photo; sideways,
  // it pages to the next one. Up pulls the info panel open; down puts it away
  // when it is open, and closes the viewer when it is not.
  const swipe = useViewerSwipe({ width, height, rest: fitRect(aspect, width, height), enabled: !zoomed, dismiss, info });
  const vertical = swipe.gesture;

  const gesture = Gesture.Simultaneous(pinch, pan, vertical, hold, Gesture.Exclusive(doubleTap, singleTap));

  const transform = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));
  const photoFade = useAnimatedStyle(() => ({ opacity: photoOpacity ? photoOpacity.value : 1 }));
  return (
    <GestureDetector gesture={gesture}>
      <Reanimated.View style={[{ width, height }, swipe.style]} collapsable={false}>
        <Reanimated.View style={{ width, height, overflow: 'hidden' }} collapsable={false}>
          <Reanimated.View style={[{ width, height }, transform]}>
            {drawnFor !== recyclingKey && <PhotoBlur source={blur} aspect={aspect} width={width} height={height} />}
            {behind ? (
              <View style={StyleSheet.absoluteFill} pointerEvents="none">
                {behind}
              </View>
            ) : null}
            <Reanimated.View style={[{ width, height }, photoFade]}>
              {/* No fade: the placeholder is the same photo, and a cross-fade from
                  soft to sharp is exactly the "low resolution first" look. */}
              <Image
                source={source}
                placeholder={placeholder}
                placeholderContentFit="contain"
                onError={onError}
                onLoad={() => {
                  setDrawnFor(recyclingKey);
                  onLoad?.();
                }}
                style={{ width, height }}
                contentFit="contain"
                transition={0}
                cachePolicy={imageCache()}
                recyclingKey={recyclingKey}
              />
            </Reanimated.View>
          </Reanimated.View>
        </Reanimated.View>
      </Reanimated.View>
    </GestureDetector>
  );
}
