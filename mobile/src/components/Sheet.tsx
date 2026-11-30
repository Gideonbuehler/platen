import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Modal, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Reanimated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '../lib/session';
import { radius, spacing } from '../lib/theme';

const OPEN = { damping: 22, stiffness: 240, mass: 0.9 };
const CLOSE = { duration: 200, easing: Easing.in(Easing.cubic) };

/**
 * A panel that springs up from the bottom over a dimmed screen, and can be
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
  const height = useSharedValue(600);
  const closing = useRef(false);

  useEffect(() => {
    progress.value = withSpring(1, OPEN);
  }, [progress]);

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
          else drag.value = withSpring(0, OPEN);
        }),
    [dismiss, drag],
  );

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * (height.value + 40) + drag.value }],
  }));

  return (
    <Modal transparent visible statusBarTranslucent animationType="none" onRequestClose={dismiss}>
      <GestureHandlerRootView style={styles.fill}>
        <Reanimated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable style={styles.fill} onPress={dismiss} accessibilityLabel="Close" />
        </Reanimated.View>
        <Reanimated.View
          style={[styles.panel, { paddingBottom: insets.bottom + spacing.md }, style, panelStyle]}
          onLayout={(event) => {
            height.value = event.nativeEvent.layout.height;
          }}
        >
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
    backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.5)' },
    panel: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      maxHeight: '75%',
      backgroundColor: p.surfaceOverlay,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.borderDefault,
      elevation: 16,
      shadowColor: '#000',
      shadowOpacity: 0.3,
      shadowRadius: 24,
    },
    grabArea: { alignItems: 'center', paddingTop: spacing.sm, paddingBottom: spacing.md },
    grabber: { width: 36, height: 4, borderRadius: radius.full, backgroundColor: p.borderDefault },
  });
