import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
import { onDialog, onToast, type Dialog, type DialogButton, type Toast } from '../lib/dialog';
import { haptic } from '../lib/nativeMedia';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { PressableScale } from './PressableScale';

/**
 * Draws the app's dialogs and toasts (src/lib/dialog.ts). Mounted once, at
 * the root.
 *
 * A dialog is a card that springs up from the bottom over a dimmed screen,
 * and can be swiped back down to cancel. It sits in a Modal so it also
 * covers other sheets (the album picker) that are open beneath it.
 */

const OPEN = { damping: 22, stiffness: 240, mass: 0.9 };
const CLOSE = { duration: 180, easing: Easing.in(Easing.cubic) };
const SWIPE_TO_CLOSE = 90;

type Palette = ReturnType<typeof useSession>['palette'];

function DialogCard({ dialog, onClosed }: { dialog: Dialog; onClosed: () => void }) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const insets = useSafeAreaInsets();

  const progress = useSharedValue(0);
  const drag = useSharedValue(0);
  const height = useSharedValue(400);
  const closing = useRef(false);

  useEffect(() => {
    progress.value = withSpring(1, OPEN);
    if (dialog.tone === 'danger') haptic('tap');
  }, [progress, dialog.tone]);

  const close = useCallback(
    (button?: DialogButton) => {
      if (closing.current) return;
      closing.current = true;
      progress.value = withTiming(0, CLOSE, (finished) => {
        if (finished) runOnJS(onClosed)();
      });
      // The choice runs straight away: what it opens next waits for this to go.
      button?.onPress?.();
    },
    [progress, onClosed],
  );

  const cancel = useCallback(() => {
    if (dialog.cancelable === false) return;
    close(dialog.buttons.find((button) => button.style === 'cancel'));
  }, [close, dialog]);

  const swipe = useMemo(
    () =>
      Gesture.Pan()
        .enabled(dialog.cancelable !== false)
        .onUpdate((event) => {
          // Down follows the finger; up gives a little, then stops.
          drag.value = event.translationY > 0 ? event.translationY : event.translationY / 6;
        })
        .onEnd((event) => {
          if (event.translationY > SWIPE_TO_CLOSE || event.velocityY > 900) runOnJS(cancel)();
          else drag.value = withSpring(0, OPEN);
        }),
    [cancel, drag, dialog.cancelable],
  );

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const cardStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * (height.value + 40) + drag.value }],
  }));

  const actions = dialog.buttons.filter((button) => button.style !== 'cancel');
  const cancelButton = dialog.buttons.find((button) => button.style === 'cancel');
  const tint =
    dialog.tone === 'danger' ? palette.danger : dialog.tone === 'accent' ? palette.accent : palette.textSecondary;
  const tintBackground =
    dialog.tone === 'danger' ? palette.dangerMuted : dialog.tone === 'accent' ? palette.accentMuted : palette.surfaceRaised;

  return (
    <Modal transparent visible statusBarTranslucent animationType="none" onRequestClose={cancel}>
      {/* A Modal is its own window: gestures inside need their own root. */}
      <GestureHandlerRootView style={styles.fill}>
        <Reanimated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable style={styles.fill} onPress={cancel} accessibilityLabel="Dismiss" />
        </Reanimated.View>

        <GestureDetector gesture={swipe}>
          <Reanimated.View
            style={[styles.card, { marginBottom: insets.bottom + spacing.md }, cardStyle]}
            onLayout={(event) => {
              height.value = event.nativeEvent.layout.height;
            }}
            accessibilityViewIsModal
          >
            <View style={styles.grabber} />
            {dialog.icon && (
              <View style={[styles.icon, { backgroundColor: tintBackground }]}>
                <Ionicons name={dialog.icon} size={24} color={tint} />
              </View>
            )}
            <Text style={styles.title} accessibilityRole="header">
              {dialog.title}
            </Text>
            {dialog.message ? <Text style={styles.message}>{dialog.message}</Text> : null}

            <View style={styles.buttons}>
              {actions.map((button, index) => {
                const destructive = button.style === 'destructive';
                // The one choice, or the last of several, is the main one.
                const primary = !destructive && index === actions.length - 1;
                return (
                  <PressableScale
                    key={`${button.text}-${index}`}
                    onPress={() => close(button)}
                    style={[
                      styles.button,
                      destructive ? styles.destructive : primary ? styles.primary : styles.secondary,
                    ]}
                    accessibilityRole="button"
                  >
                    <Text
                      style={[
                        styles.buttonText,
                        destructive ? styles.destructiveText : primary ? styles.primaryText : null,
                      ]}
                    >
                      {button.text}
                    </Text>
                  </PressableScale>
                );
              })}
              {cancelButton && (
                <PressableScale
                  onPress={() => close(cancelButton)}
                  style={[styles.button, styles.cancel]}
                  accessibilityRole="button"
                >
                  <Text style={[styles.buttonText, styles.cancelText]}>{cancelButton.text}</Text>
                </PressableScale>
              )}
            </View>
          </Reanimated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

function ToastPill({ toast, onGone }: { toast: Toast; onGone: () => void }) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const insets = useSafeAreaInsets();
  const shown = useSharedValue(0);

  useEffect(() => {
    if (toast.tone === 'success') haptic('confirm');
    else if (toast.tone === 'error') haptic('reject');
    shown.value = withSpring(1, OPEN);
    const timer = setTimeout(() => {
      shown.value = withTiming(0, { duration: 220 }, (finished) => {
        if (finished) runOnJS(onGone)();
      });
    }, 2600);
    return () => clearTimeout(timer);
  }, [toast, shown, onGone]);

  const style = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateY: (1 - shown.value) * 24 }, { scale: 0.96 + shown.value * 0.04 }],
  }));

  const color = toast.tone === 'success' ? palette.success : toast.tone === 'error' ? palette.danger : palette.textSecondary;
  const icon = toast.icon ?? (toast.tone === 'success' ? 'checkmark-circle' : toast.tone === 'error' ? 'alert-circle' : undefined);

  return (
    <Reanimated.View pointerEvents="none" style={[styles.toast, { bottom: insets.bottom + 96 }, style]}>
      {icon && <Ionicons name={icon} size={18} color={color} />}
      <Text style={styles.toastText} numberOfLines={2}>
        {toast.message}
      </Text>
    </Reanimated.View>
  );
}

export function DialogHost() {
  const [queue, setQueue] = useState<Dialog[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => onDialog((dialog) => setQueue((current) => [...current, dialog])), []);
  useEffect(() => onToast(setToast), []);

  const next = useCallback(() => setQueue((current) => current.slice(1)), []);
  const clearToast = useCallback(() => setToast(null), []);

  return (
    <>
      {toast && <ToastPill key={toast.id} toast={toast} onGone={clearToast} />}
      {queue[0] && <DialogCard key={queue[0].id} dialog={queue[0]} onClosed={next} />}
    </>
  );
}

const makeStyles = (p: Palette) =>
  StyleSheet.create({
    fill: { flex: 1 },
    backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.5)' },
    card: {
      position: 'absolute',
      left: spacing.md,
      right: spacing.md,
      bottom: 0,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.sm,
      paddingBottom: spacing.lg,
      borderRadius: 28,
      backgroundColor: p.surfaceOverlay,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.borderDefault,
      alignItems: 'center',
      elevation: 12,
      shadowColor: '#000',
      shadowOpacity: 0.3,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 8 },
    },
    grabber: {
      width: 36,
      height: 4,
      borderRadius: radius.full,
      backgroundColor: p.borderDefault,
      marginBottom: spacing.lg,
    },
    icon: {
      width: 52,
      height: 52,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spacing.md,
    },
    title: {
      fontSize: fontSize.lg,
      fontWeight: '700',
      color: p.textPrimary,
      textAlign: 'center',
    },
    message: {
      fontSize: fontSize.sm,
      lineHeight: 20,
      color: p.textSecondary,
      textAlign: 'center',
      marginTop: spacing.sm,
    },
    buttons: { alignSelf: 'stretch', gap: spacing.sm, marginTop: spacing.xl },
    button: {
      height: 50,
      borderRadius: radius.lg,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
    },
    primary: { backgroundColor: p.accent },
    secondary: { backgroundColor: p.surfaceRaised },
    destructive: { backgroundColor: p.danger },
    cancel: { height: 44 },
    buttonText: { fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary },
    primaryText: { color: '#fff' },
    destructiveText: { color: '#fff' },
    cancelText: { color: p.textSecondary, fontWeight: '500' },
    toast: {
      position: 'absolute',
      alignSelf: 'center',
      maxWidth: '88%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      borderRadius: radius.full,
      backgroundColor: p.surfaceOverlay,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.borderDefault,
      elevation: 10,
      shadowColor: '#000',
      shadowOpacity: 0.25,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
    },
    toastText: { color: p.textPrimary, fontSize: fontSize.sm, fontWeight: '500', flexShrink: 1 },
  });
