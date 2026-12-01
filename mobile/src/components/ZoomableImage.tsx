import { useCallback, useEffect, useState } from 'react';
import { Image, type ImageSource } from 'expo-image';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import {
  clampScale,
  clampTranslate,
  dismissProgress,
  dismissScale,
  draggedRect,
  DOUBLE_TAP_SCALE,
  infoProgress,
  shouldDismiss,
  shouldOpenInfo,
  zoomAbout,
} from '../lib/zoomMath';
import { CLOSE_EASING, CLOSE_MS, fitRect, type Rect } from '../lib/zoomTransition';
import type { FlightValues } from './FlyingPhoto';

/**
 * A close made ready while the finger is still down: the photo that will
 * shrink into its tile is loaded and its tile found, so letting go launches
 * it at once, on the UI thread, with no wait for JavaScript.
 */
export interface CloseLaunch {
  values: FlightValues;
  /** 1 once the flying photo is drawn and ready to go. */
  armed: SharedValue<number>;
  /** Where it lands, in the viewer's coordinates; null fades it where it is. */
  target: SharedValue<Rect | null>;
  /** It has set off: the viewer hides what it stands in for. */
  onLaunched: () => void;
  onLanded: () => void;
}

/** Swiping down to close: what the viewer around the photo needs to follow along. */
export interface DismissHandlers {
  /** 0 at rest, 1 when dragged well down; the viewer fades its backdrop with it. */
  progress: SharedValue<number>;
  onStart: () => void;
  /** Let go too early: the photo has gone back to where it was. */
  onCancel: () => void;
  /** Let go far enough down: close from where the photo is now. */
  onDismiss: (from: Rect) => void;
  /** When ready in time, letting go launches the close here instead of calling onDismiss. */
  launch?: CloseLaunch;
}

/** Swiping up for the info panel: the viewer draws the panel, the photo only drives it. */
export interface InfoHandlers {
  /** 0 closed, 1 open; written on the UI thread as the finger moves. */
  progress: SharedValue<number>;
  /** The panel's height, for how far a drag has to go. */
  height: SharedValue<number>;
  /** A drag on the panel has begun: the viewer stops paging sideways meanwhile. */
  onDragStart: () => void;
  onOpen: () => void;
  onClose: () => void;
}

const SPRING_BACK = { damping: 22, stiffness: 260 };
/** The info panel settling open: quick, with no bounce past the top. */
export const INFO_SPRING = { damping: 26, stiffness: 300, overshootClamping: true };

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
  placeholder,
  aspect = 1,
  dismiss,
  info,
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
  /** Shown until `source` has loaded: the grid's thumbnail, already in memory. */
  placeholder?: ImageSource;
  /** Width over height of the photo, to know where it sits when closed by a swipe. */
  aspect?: number;
  /** Swipe down to close; off when not given. */
  dismiss?: DismissHandlers;
  /** Swipe up for the info panel, and down to put it away; off when not given. */
  info?: InfoHandlers;
}) {
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startScale = useSharedValue(1);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const [zoomed, setZoomed] = useState(false);
  // The swipe down, applied over the zoom: the whole frame follows the finger.
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const dragScale = useSharedValue(1);
  // Hidden the moment a close is launched: the flying photo stands in for it.
  const shown = useSharedValue(1);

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

  // Where the photo rests when not dragged, for working out where it is mid-drag.
  const rest = fitRect(aspect, width, height);
  const progress = dismiss?.progress;
  const onDismissStart = dismiss?.onStart;
  const onDismissCancel = dismiss?.onCancel;
  const onDismiss = dismiss?.onDismiss;
  const launch = dismiss?.launch;

  const infoShown = info?.progress;
  const infoHeight = info?.height;
  const onInfoOpen = info?.onOpen;
  const onInfoClose = info?.onClose;
  const onInfoDragStart = info?.onDragStart;
  // What a vertical drag is doing: 1 closing the viewer, 2 moving the info
  // panel, 0 nothing, -1 not decided yet. Decided on its first movement, not
  // as it starts: on some Android versions the start event still reports no
  // movement, so nothing was ever chosen and neither swipe did anything.
  const mode = useSharedValue(0);
  const infoFrom = useSharedValue(0);

  // Only at normal size: zoomed in, a drag looks around the photo; sideways,
  // it pages to the next one. Up pulls the info panel open; down puts it away
  // when it is open, and closes the viewer when it is not.
  const vertical = Gesture.Pan()
    .enabled((!!dismiss || !!info) && !zoomed)
    // A clearly vertical start before it takes over, and it gives way early
    // to a sideways one: a slightly diagonal swipe pages, as it should.
    .activeOffsetY([-20, 20])
    .failOffsetX([-10, 10])
    .maxPointers(1)
    .onStart(() => {
      mode.value = -1;
    })
    .onUpdate((event) => {
      if (mode.value === -1) {
        const up = event.translationY < 0 || (event.translationY === 0 && event.velocityY < 0);
        const open = infoShown ? infoShown.value : 0;
        if (infoShown && (up || open > 0.01)) {
          mode.value = 2;
          infoFrom.value = open;
          if (onInfoDragStart) runOnJS(onInfoDragStart)();
        } else if (onDismiss && !up) {
          mode.value = 1;
          if (onDismissStart) runOnJS(onDismissStart)();
        } else {
          mode.value = 0;
        }
      }
      if (mode.value === 2 && infoShown && infoHeight) {
        infoShown.value = infoProgress(infoFrom.value, event.translationY, infoHeight.value);
        return;
      }
      if (mode.value !== 1) return;
      const amount = dismissProgress(event.translationY, height);
      dragX.value = event.translationX;
      // Above the resting place it resists, so it is clear up is not a way out.
      dragY.value = event.translationY > 0 ? event.translationY : event.translationY * 0.25;
      dragScale.value = dismissScale(amount);
      if (progress) progress.value = amount;
    })
    .onEnd((event, success) => {
      if (mode.value === 2 && infoShown) {
        // Decided by where it is and how it was moving, even when the drag was
        // cut short (the photo strip taking a sideways drift): snapping shut
        // then was why the panel only stayed after a long swipe.
        if (shouldOpenInfo(infoShown.value, event.velocityY)) {
          infoShown.value = withSpring(1, INFO_SPRING);
          if (onInfoOpen) runOnJS(onInfoOpen)();
        } else {
          infoShown.value = withTiming(0, { duration: 200 });
          if (onInfoClose) runOnJS(onInfoClose)();
        }
        return;
      }
      if (mode.value !== 1) return;
      if (success && shouldDismiss(dragY.value, event.velocityY, height)) {
        const from = draggedRect(rest, width, height, dragX.value, dragY.value, dragScale.value);
        if (launch && launch.armed.value === 1) {
          // Straight from where the finger left it, this frame.
          const fly = launch.values;
          const timing = { duration: CLOSE_MS, easing: CLOSE_EASING };
          const landed = launch.onLanded;
          fly.x.value = from.x;
          fly.y.value = from.y;
          fly.width.value = from.width;
          fly.height.value = from.height;
          fly.opacity.value = 1;
          shown.value = 0;
          if (progress) progress.value = withTiming(1, timing);
          const to = launch.target.value;
          if (to) {
            fly.x.value = withTiming(to.x, timing);
            fly.y.value = withTiming(to.y, timing);
            fly.width.value = withTiming(to.width, timing);
            fly.height.value = withTiming(to.height, timing, (finished) => {
              if (finished) runOnJS(landed)();
            });
          } else {
            fly.opacity.value = withTiming(0, timing, (finished) => {
              if (finished) runOnJS(landed)();
            });
          }
          runOnJS(launch.onLaunched)();
          return;
        }
        if (onDismiss) runOnJS(onDismiss)(from);
        return;
      }
      dragX.value = withSpring(0, SPRING_BACK);
      dragY.value = withSpring(0, SPRING_BACK);
      dragScale.value = withSpring(1, SPRING_BACK);
      if (progress) progress.value = withTiming(0, { duration: 200 });
      if (onDismissCancel) runOnJS(onDismissCancel)();
    });

  const gesture = Gesture.Simultaneous(pinch, pan, vertical, Gesture.Exclusive(doubleTap, singleTap));

  const transform = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));
  const dragStyle = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateX: dragX.value }, { translateY: dragY.value }, { scale: dragScale.value }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Reanimated.View style={[{ width, height }, dragStyle]} collapsable={false}>
        <Reanimated.View style={{ width, height, overflow: 'hidden' }} collapsable={false}>
          <Reanimated.View style={[{ width, height }, transform]}>
            {/* No fade: the placeholder is the same photo, and a cross-fade from
                soft to sharp is exactly the "low resolution first" look. */}
            <Image
              source={source}
              placeholder={placeholder}
              placeholderContentFit="contain"
              onError={onError}
              onLoad={onLoad}
              style={{ width, height }}
              contentFit="contain"
              transition={0}
              cachePolicy="memory-disk"
              recyclingKey={recyclingKey}
            />
          </Reanimated.View>
        </Reanimated.View>
      </Reanimated.View>
    </GestureDetector>
  );
}
