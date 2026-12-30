import { useCallback, useMemo, useRef } from 'react';
import { Modal, Pressable, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Reanimated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '../lib/session';
import { duration, easeIn, easeOut, springySoft } from '../lib/motion';
import { spacing } from '../lib/theme';
import { Glass } from './Glass';

const OPEN = springySoft;
/** It floats this far in from the edges of the screen. */
const INSET = 8;
const RADIUS = 36;
const CLOSE = { duration: duration.base, easing: easeIn };

/**
 * A panel of glass that springs up from the bottom over a dimmed screen, and can be
 * swiped back down. It animates out before it goes: `children` is given a
 * `close` to call (with what to do once it has gone) instead of the parent
 * simply unmounting it.
 */
export function Sheet({
  onClosed,
  children,
  style,
}: {
  /** Called once it has animated away, whether closed by `close`, a swipe, Back or a tap outside. */
  onClosed: () => void;
  children: (close: (then?: () => void) => void) => React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const insets = useSafeAreaInsets();
  const progress = useSharedValue(0);
  const drag = useSharedValue(0);
  // Until it is measured, the panel is taken to be as tall as the window, so
  // it starts out of sight whatever it holds.
  const window = useWindowDimensions();
  const height = useSharedValue(window.height);
  const closing = useRef(false);
  const opened = useRef(false);

  // Opens once its height is known. Started any earlier, a short sheet rose
  // from a guessed 600 points and seemed to appear part way through its ease,
  // and a taller one showed its top edge for a frame before jumping down.
  const open = useCallback(
    (measured: number) => {
      height.value = measured;
      if (opened.current) return;
      opened.current = true;
      progress.value = withTiming(1, OPEN);
    },
    [height, progress],
  );

  const close = useCallback(
    (then?: () => void) => {
      if (closing.current) return;
      closing.current = true;
      const done = () => {
        onClosed();
        then?.();
      };
      progress.value = withTiming(0, CLOSE, (finished) => {
        if (finished) runOnJS(done)();
      });
    },
    [progress, onClosed],
  );
  const dismiss = useCallback(() => close(), [close]);

  const swipe = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-12, 12])
        .onUpdate((event) => {
          drag.value = event.translationY > 0 ? event.translationY : event.translationY / 6;
        })
        .onEnd((event) => {
          if (event.translationY > 100 || event.velocityY > 900) runOnJS(dismiss)();
          else drag.value = withTiming(0, { duration: duration.base, easing: easeOut });
        }),
    [dismiss, drag],
  );

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * (height.value + 80) + drag.value }],
  }));

  return (
    <Modal transparent visible statusBarTranslucent animationType="none" onRequestClose={dismiss}>
      <GestureHandlerRootView style={styles.fill}>
        <Reanimated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable style={styles.fill} onPress={dismiss} accessibilityLabel="Close" />
        </Reanimated.View>
        <Reanimated.View
          style={[styles.panel, { bottom: Math.max(insets.bottom, INSET) }, style, panelStyle]}
          onLayout={(event) => open(event.nativeEvent.layout.height)}
        >
          <Glass radius={RADIUS} deep />
          <GestureDetector gesture={swipe}>
            <View style={styles.grabArea}>
              <View style={styles.grabber} />
            </View>
          </GestureDetector>
          {children(close)}
        </Reanimated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    fill: { flex: 1 },
    backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(4,2,10,0.5)' },
    panel: {
      position: 'absolute',
      left: INSET,
      right: INSET,
      maxHeight: '75%',
      paddingBottom: spacing.lg,
      borderRadius: RADIUS,
      overflow: 'hidden',
    },
    grabArea: { alignItems: 'center', paddingTop: spacing.sm, paddingBottom: spacing.md },
    grabber: { width: 36, height: 5, borderRadius: 3, backgroundColor: p.grabber },
  });
