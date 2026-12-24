import { Gesture } from 'react-native-gesture-handler';
import {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { dismissProgress, dismissScale, draggedRect, infoProgress, shouldDismiss, shouldOpenInfo } from '../lib/zoomMath';
import { CLOSE_EASING, CLOSE_MS, type Rect } from '../lib/zoomTransition';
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

/**
 * Sets a readied close off from where the photo is now. Every value here
 * reaches the screen in the same frame (FlyingPhoto moves by transforms
 * only), so the page and the flying photo swap places without a frame of
 * either in the wrong spot. Closing by a swipe and by the button are both this.
 */
export function launchClose(launch: CloseLaunch, from: Rect, to: Rect | null, progress?: SharedValue<number>): void {
  'worklet';
  const fly = launch.values;
  const timing = { duration: CLOSE_MS, easing: CLOSE_EASING };
  const landed = launch.onLanded;
  fly.x.value = from.x;
  fly.y.value = from.y;
  fly.width.value = from.width;
  fly.height.value = from.height;
  fly.opacity.value = 1;
  if (progress) progress.value = withTiming(1, timing);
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

/** Swiping up for the info panel: the viewer draws the panel, the page only drives it. */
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

const SPRING_BACK = { damping: 20, stiffness: 240 };
/** The info panel settling open: quick, with no bounce past the top. */
export const INFO_SPRING = { damping: 24, stiffness: 260 };

/**
 * Swiping a viewer page up or down: down closes the viewer (the page follows
 * the finger, shrinking, and letting go far enough sends it back into its
 * tile), up pulls the info panel open, and down puts the panel away again.
 *
 * Shared by photos (ZoomableImage) and videos (the viewer's VideoPage): a video
 * had no swipe of its own, so swiping down on one did nothing. The page
 * applies `style` to the view it wraps in a GestureDetector with `gesture`.
 */
export function useViewerSwipe({
  width,
  height,
  rest,
  enabled,
  dismiss,
  info,
}: {
  /** The page: the frame that follows the finger. */
  width: number;
  height: number;
  /** Where the photo or video sits on the page at rest, to know where it is mid-drag. */
  rest: Rect;
  /** Off while something else owns vertical drags, as a zoomed-in photo does. */
  enabled: boolean;
  /** Swipe down to close; off when not given. */
  dismiss?: DismissHandlers;
  /** Swipe up for the info panel, and down to put it away; off when not given. */
  info?: InfoHandlers;
}) {
  // The swipe down, applied over everything else: the whole page follows the finger.
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const dragScale = useSharedValue(1);
  // Hidden the moment a close is launched: the flying photo stands in for it.
  const shown = useSharedValue(1);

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
  // panel, 0 nothing, -1 not decided yet. Decided on its first movement.
  const mode = useSharedValue(0);
  const infoFrom = useSharedValue(0);

  const gesture = Gesture.Pan()
    .enabled((!!dismiss || !!info) && enabled)
    // Down is taken before the photo strip takes sideways (Android gives it a
    // swipe 8 points across): a thumb swinging a little to one side on its way
    // down still closes. Up asks for more, and a clearly sideways start is
    // left to the strip.
    //
    // Thresholds, not a decision made by hand in touch callbacks
    // (manualActivation): with that, swiping stopped working after the first.
    .activeOffsetY([-12, 6])
    .failOffsetX([-14, 14])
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
          shown.value = 0;
          launchClose(launch, from, launch.target.value, progress);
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

  const style = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateX: dragX.value }, { translateY: dragY.value }, { scale: dragScale.value }],
  }));

  return { gesture, style };
}
