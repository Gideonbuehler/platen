import { useCallback, useEffect, useMemo, useRef } from 'react';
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
  /** Its image is drawn and it is about to move: hide what it stands in for. */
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

/** The most a photo waits to be drawn before moving anyway. */
const DRAW_WAIT_MS = 150;

/**
 * The photo that moves between a tile and the full screen, drawn by the
 * viewer itself, above its pages and below its controls.
 *
 * It waits until its image is drawn before it moves: an image view loads
 * asynchronously even from memory, and starting at once would leave a frame
 * with the tile or page already hidden and nothing yet in its place.
 */
export function FlyingPhoto({ flight, values }: { flight: Flight | null; values: FlightValues }) {
  const { x, y, width, height, opacity } = values;
  const started = useRef<number | null>(null);
  const flightRef = useRef(flight);
  flightRef.current = flight;

  const start = useCallback(() => {
    const now = flightRef.current;
    if (!now || started.current === now.key) return;
    // Drawn and waiting to be launched by the gesture.
    if (now.armed) {
      now.armed.value = 1;
      return;
    }
    started.current = now.key;
    opacity.value = 1;
    now.onStart();

    const landed = now.onLanded;
    const timing = { duration: now.duration, easing: now.easing };
    if (!now.to) {
      opacity.value = withTiming(0, timing, (finished) => {
        if (finished) runOnJS(landed)();
      });
      return;
    }
    x.value = withTiming(now.to.x, timing);
    y.value = withTiming(now.to.y, timing);
    width.value = withTiming(now.to.width, timing);
    height.value = withTiming(now.to.height, timing, (finished) => {
      if (finished) runOnJS(landed)();
    });
  }, [x, y, width, height, opacity]);

  // A new flight: placed where it starts, invisible until its image is drawn.
  useEffect(() => {
    if (!flight) return;
    x.value = flight.from.x;
    y.value = flight.from.y;
    width.value = flight.from.width;
    height.value = flight.from.height;
    opacity.value = 0;
    if (flight.armed) {
      flight.armed.value = 0;
      return;
    }
    const timer = setTimeout(start, DRAW_WAIT_MS);
    return () => clearTimeout(timer);
    // Only a new flight restarts it; its callbacks may change identity meanwhile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flight?.key]);

  const style = useAnimatedStyle(() => ({
    left: x.value,
    top: y.value,
    width: width.value,
    height: height.value,
    opacity: opacity.value,
  }));

  if (!flight) return null;
  return (
    <Reanimated.View style={[styles.photo, style]} pointerEvents="none">
      <Image
        source={flight.placeholder ?? flight.source}
        onLoad={start}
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
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  photo: { position: 'absolute', overflow: 'hidden' },
});
