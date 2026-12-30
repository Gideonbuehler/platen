import { memo, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { Image, type ImageSource } from 'expo-image';
import Reanimated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
  type WithTimingConfig,
} from 'react-native-reanimated';
import { coverScale, fitRect, frameOnto, layerScale, type Rect } from '../lib/flightMath';
import { imageCache } from '../lib/unlocks';

/** One move of a photo between its tile and the full screen. */
export interface Flight {
  /** A new key is a new flight. */
  key: number;
  source: ImageSource;
  /**
   * Drawn under `source` until it loads: the tile's thumbnail, already in
   * memory. Only for a flight that starts at its tile: it is first drawn as
   * the tile drew it, at `from`'s size, which is how it comes from memory.
   */
  placeholder?: ImageSource;
  /** Width over height of the photo: where it sits when it fills the screen. */
  aspect: number;
  from: Rect;
  /** Where it lands; null fades it out where it is. */
  to: Rect | null;
  duration: number;
  easing: WithTimingConfig['easing'];
  /** It is moving: hide what it stands in for. */
  onStart: () => void;
  onLanded: () => void;
  /**
   * Set off from elsewhere rather than here: the photo loads, invisible, and
   * this turns 1 once it is drawn and ready. Closing by a swipe arms a flight
   * while the finger is still down, and the gesture launches it on the UI
   * thread the moment the finger lifts (see FlightValues).
   */
  armed?: SharedValue<number>;
}

/**
 * The flight under way or readied, kept outside React's state: only the
 * flying photo draws again when it changes. As the viewer's own state, readying
 * a close re-rendered all of the viewer just as a drag began, which held the
 * photo still for a tenth of a second.
 */
export interface Flights {
  get: () => Flight | null;
  set: (next: Flight | null | ((current: Flight | null) => Flight | null)) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createFlights(initial: Flight | null): Flights {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (next) => {
      const value = typeof next === 'function' ? next(current) : next;
      if (value === current) return;
      current = value;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Where the flying photo is and how visible: shared, so a gesture can move it directly. */
export interface FlightValues {
  x: SharedValue<number>;
  y: SharedValue<number>;
  width: SharedValue<number>;
  height: SharedValue<number>;
  opacity: SharedValue<number>;
}

export function useFlightValues(): FlightValues {
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const width = useSharedValue(0);
  const height = useSharedValue(0);
  const opacity = useSharedValue(0);
  return useMemo(() => ({ x, y, width, height, opacity }), [x, y, width, height, opacity]);
}

/**
 * The photo that moves between a tile and the full screen, drawn by the
 * viewer itself, above its pages and below its controls.
 *
 * A flight sets off as it is committed, on the UI thread, without waiting to
 * hear back that its image has drawn. Waiting went through the JavaScript
 * thread, which is at its busiest just then (the viewer has only just
 * appeared), and held every photo still for a third of a second or more
 * before it moved. Its images are the ones already on screen (the tile's
 * thumbnail opening, the page's photo closing), in memory, and draw in the
 * first frame or two; what it stands in for is hidden a frame or two later
 * anyway, by the same thread.
 *
 * It moves by opacity and transforms alone, never by resizing (see
 * src/lib/flightMath.ts): those reach the screen together, in the frame they
 * are set, so a swipe that lets go hands over to it without a jump. Each
 * image is laid out once, at the size it was last drawn at (the tile's
 * thumbnail at the tile's size, the page's photo at the screen's), which is
 * also what lets it come straight from memory.
 *
 * Always mounted, so its position is never a stale one for a frame.
 */
export const FlyingPhoto = memo(function FlyingPhoto({ flights, values }: { flights: Flights; values: FlightValues }) {
  const flight = useSyncExternalStore(flights.subscribe, flights.get, flights.get);
  const { x, y, width, height, opacity } = values;
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const flightRef = useRef(flight);
  flightRef.current = flight;
  // The photo's own rectangle when it fills the screen, and the tile's size:
  // set with the rest as a flight starts, so they reach the screen with it.
  const photoWidth = useSharedValue(screenWidth);
  const photoHeight = useSharedValue(screenHeight);
  const tileWidth = useSharedValue(1);
  const tileHeight = useSharedValue(1);

  // A new flight: placed where it starts, and off at once.
  useLayoutEffect(() => {
    if (!flight) {
      opacity.value = 0;
      return;
    }
    const photo = fitRect(flight.aspect, screenWidth, screenHeight);
    photoWidth.value = photo.width;
    photoHeight.value = photo.height;
    tileWidth.value = flight.from.width;
    tileHeight.value = flight.from.height;
    x.value = flight.from.x;
    y.value = flight.from.y;
    width.value = flight.from.width;
    height.value = flight.from.height;
    if (flight.armed) {
      opacity.value = 0;
      flight.armed.value = 0;
      return;
    }
    opacity.value = 1;
    flight.onStart();

    const landed = flight.onLanded;
    const timing = { duration: flight.duration, easing: flight.easing };
    if (!flight.to) {
      opacity.value = withTiming(0, timing, (finished) => {
        if (finished) runOnJS(landed)();
      });
      return;
    }
    x.value = withTiming(flight.to.x, timing);
    y.value = withTiming(flight.to.y, timing);
    width.value = withTiming(flight.to.width, timing);
    height.value = withTiming(flight.to.height, timing, (finished) => {
      if (finished) runOnJS(landed)();
    });
    // Only a new flight restarts it; its callbacks may change identity meanwhile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flight?.key]);

  // An armed flight is ready to launch once its photo has drawn.
  const loaded = () => {
    const now = flightRef.current;
    if (now?.armed) now.armed.value = 1;
  };

  // The frame: the whole screen, moved and stretched onto where the photo is, clipping to it.
  const frameStyle = useAnimatedStyle(() => {
    const at = frameOnto({ x: x.value, y: y.value, width: width.value, height: height.value }, screenWidth, screenHeight);
    return {
      opacity: opacity.value,
      transform: [
        { translateX: at.translateX },
        { translateY: at.translateY },
        { scaleX: at.scaleX },
        { scaleY: at.scaleY },
      ],
    };
  });
  // The photo as the page draws it, the size of the screen, stretched back and
  // scaled to cover the frame.
  const photoStyle = useAnimatedStyle(() => {
    const rect = { x: x.value, y: y.value, width: width.value, height: height.value };
    const s = layerScale(rect, screenWidth, screenHeight, coverScale(rect, photoWidth.value, photoHeight.value));
    return { transform: [{ scaleX: s.scaleX }, { scaleY: s.scaleY }] };
  });
  // The tile's thumbnail as the tile draws it, at the tile's size, the same way.
  const tileStyle = useAnimatedStyle(() => {
    const rect = { x: x.value, y: y.value, width: width.value, height: height.value };
    const s = layerScale(rect, screenWidth, screenHeight, coverScale(rect, tileWidth.value, tileHeight.value));
    return { transform: [{ scaleX: s.scaleX }, { scaleY: s.scaleY }] };
  });

  const placeholder = flight?.placeholder;
  // On the phone the thumbnail is the photo itself: no second copy of it.
  const separatePlaceholder = !!placeholder && !!flight && placeholder.uri !== flight.source.uri;

  return (
    <Reanimated.View
      style={[styles.frame, { width: screenWidth, height: screenHeight }, frameStyle]}
      pointerEvents="none"
    >
      {flight && placeholder && (
        <Reanimated.View
          style={[
            styles.centred,
            {
              left: (screenWidth - flight.from.width) / 2,
              top: (screenHeight - flight.from.height) / 2,
              width: flight.from.width,
              height: flight.from.height,
            },
            tileStyle,
          ]}
        >
          {/* Keyed by flight: a new flight never shows the last one's photo. */}
          <Image
            key={flight.key}
            source={placeholder}
            onLoad={loaded}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy={imageCache()}
            transition={0}
          />
        </Reanimated.View>
      )}
      {flight && (
        <Reanimated.View style={[StyleSheet.absoluteFill, photoStyle]}>
          {separatePlaceholder && (
            <Image
              key={`placeholder-${flight.key}`}
              source={placeholder}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              cachePolicy={imageCache()}
              transition={0}
            />
          )}
          <Image
            key={flight.key}
            source={flight.source}
            onLoad={loaded}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            cachePolicy={imageCache()}
            transition={0}
          />
        </Reanimated.View>
      )}
    </Reanimated.View>
  );
});

const styles = StyleSheet.create({
  frame: { position: 'absolute', left: 0, top: 0, overflow: 'hidden' },
  centred: { position: 'absolute' },
});
