import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Reanimated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { duration, easeIn, springy } from '../lib/motion';
import { spacing } from '../lib/theme';
import { Glass } from './Glass';

const RADIUS = 30;

/**
 * A panel of glass that springs open from the top right corner, under the
 * button there, and folds back into it. Closed as a Sheet is: `children` gets
 * a `close`, with what to do once it has gone.
 */
export function Popover({
  onClosed,
  children,
}: {
  onClosed: () => void;
  children: (close: (then?: () => void) => void) => ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const progress = useSharedValue(0);
  const closing = useRef(false);

  useEffect(() => {
    progress.value = withTiming(1, springy);
  }, [progress]);

  const close = useCallback(
    (then?: () => void) => {
      if (closing.current) return;
      closing.current = true;
      const done = () => {
        onClosed();
        then?.();
      };
      progress.value = withTiming(0, { duration: duration.quick, easing: easeIn }, (finished) => {
        if (finished) runOnJS(done)();
      });
    },
    [progress, onClosed],
  );
  const dismiss = useCallback(() => close(), [close]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: Math.min(1, progress.value) }));
  const panelStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, progress.value * 1.6),
    transform: [{ translateY: (progress.value - 1) * 14 }, { scale: 0.82 + progress.value * 0.18 }],
  }));

  return (
    <Modal transparent visible statusBarTranslucent animationType="none" onRequestClose={dismiss}>
      <View style={styles.fill}>
        <Reanimated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable style={styles.fill} onPress={dismiss} accessibilityLabel="Close" />
        </Reanimated.View>
        <Reanimated.View
          style={[styles.panel, { top: insets.top + 72, width: Math.min(340, width - spacing.lg * 2) }, panelStyle]}
        >
          <Glass radius={RADIUS} deep />
          {children(close)}
        </Reanimated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(4,2,10,0.4)' },
  panel: {
    position: 'absolute',
    right: spacing.lg,
    borderRadius: RADIUS,
    overflow: 'hidden',
    transformOrigin: 'top right',
  },
});
