import { useLayoutEffect, useMemo, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { Image, type ImageSource } from 'expo-image';
import Reanimated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
  type WithTimingConfig,
} from 'react-native-reanimated';
import type { Rect } from '../lib/zoomTransition';

/** One move of a photo between its tile and the full screen. */
export interface Flight {
  /** A new key is a new flight. */
  key: number;
  source: ImageSource;
  /** Drawn under `source` until it loads: the tile's thumbnail, already in memory. */
  placeholder?: ImageSource;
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
 * Always mounted, so its position is never a stale one for a frame.
 */
export function FlyingPhoto({ flight, values }: { flight: Flight | null; values: FlightValues }) {
  const { x, y, width, height, opacity } = values;
  const flightRef = useRef(flight);
  flightRef.current = flight;

  // A new flight: placed where it starts, and off at once.
  useLayoutEffect(() => {
    if (!flight) {
      opacity.value = 0;
      return;
    }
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

  const style = useAnimatedStyle(() => ({
    left: x.value,
    top: y.value,
    width: width.value,
    height: height.value,
    opacity: opacity.value,
  }));

  return (
    <Reanimated.View style={[styles.photo, style]} pointerEvents="none">
      {flight && (
        <>
          <Image
            source={flight.placeholder ?? flight.source}
            onLoad={loaded}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={0}
          />
          {flight.placeholder && (
            <Image
              source={flight.source}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={0}
            />
          )}
        </>
      )}
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  photo: { position: 'absolute', overflow: 'hidden' },
});
