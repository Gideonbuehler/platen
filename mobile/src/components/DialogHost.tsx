import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Reanimated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { onDialog, onToast, type Dialog, type DialogButton, type Toast } from '../lib/dialog';
import { duration, easeIn, easeOut } from '../lib/motion';
import { haptic } from '../lib/nativeMedia';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';

/**
 * Draws the app's dialogs and toasts (src/lib/dialog.ts). Mounted once, at
 * the root.
 *
 * A dialog is a small card in the middle of a lightly dimmed screen, with its
 * choices as text buttons along the bottom. It fades in and settles a few
 * points into place rather than flying in. It sits in a Modal so it also
 * covers other sheets (the album picker) that are open beneath it.
 */

type Palette = ReturnType<typeof useSession>['palette'];

function DialogCard({ dialog, onClosed }: { dialog: Dialog; onClosed: () => void }) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const shown = useSharedValue(0);
  const closing = useRef(false);

  useEffect(() => {
    shown.value = withTiming(1, { duration: duration.base, easing: easeOut });
    if (dialog.tone === 'danger') haptic('tap');
  }, [shown, dialog.tone]);

  const close = useCallback(
    (button?: DialogButton) => {
      if (closing.current) return;
      closing.current = true;
      shown.value = withTiming(0, { duration: duration.quick, easing: easeIn }, (finished) => {
        if (finished) runOnJS(onClosed)();
      });
      // The choice runs straight away: what it opens next waits for this to go.
      button?.onPress?.();
    },
    [shown, onClosed],
  );

  const cancel = useCallback(() => {
    if (dialog.cancelable === false) return;
    close(dialog.buttons.find((button) => button.style === 'cancel'));
  }, [close, dialog]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: shown.value }));
  const cardStyle = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateY: (1 - shown.value) * 8 }, { scale: 0.98 + shown.value * 0.02 }],
  }));

  // Cancel first, the strongest choice last, as Android lays them out.
  const ordered = [
    ...dialog.buttons.filter((button) => button.style === 'cancel'),
    ...dialog.buttons.filter((button) => button.style !== 'cancel'),
  ];
  const tint = dialog.tone === 'danger' ? palette.danger : dialog.tone === 'accent' ? palette.accent : palette.textSecondary;

  return (
    <Modal transparent visible statusBarTranslucent animationType="none" onRequestClose={cancel}>
      <Reanimated.View style={[styles.backdrop, backdropStyle]}>
        <Pressable style={styles.fill} onPress={cancel} accessibilityLabel="Dismiss" />
      </Reanimated.View>

      <View style={styles.center} pointerEvents="box-none">
        <Reanimated.View style={[styles.card, cardStyle]} accessibilityViewIsModal>
          <View style={styles.heading}>
            {dialog.icon && <Ionicons name={dialog.icon} size={18} color={tint} />}
            <Text style={styles.title} accessibilityRole="header">
              {dialog.title}
            </Text>
          </View>
          {dialog.message ? <Text style={styles.message}>{dialog.message}</Text> : null}

          <View style={styles.buttons}>
            {ordered.map((button, index) => (
              <Pressable
                key={`${button.text}-${index}`}
                onPress={() => close(button)}
                style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
                accessibilityRole="button"
              >
                <Text
                  style={[
                    styles.buttonText,
                    button.style === 'cancel'
                      ? styles.cancelText
                      : button.style === 'destructive'
                        ? styles.destructiveText
                        : styles.primaryText,
                  ]}
                >
                  {button.text}
                </Text>
              </Pressable>
            ))}
          </View>
        </Reanimated.View>
      </View>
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
    shown.value = withTiming(1, { duration: duration.base, easing: easeOut });
    const timer = setTimeout(() => {
      shown.value = withTiming(0, { duration: duration.base, easing: easeIn }, (finished) => {
        if (finished) runOnJS(onGone)();
      });
    }, 2400);
    return () => clearTimeout(timer);
  }, [toast, shown, onGone]);

  const style = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateY: (1 - shown.value) * 6 }],
  }));

  const color = toast.tone === 'success' ? palette.success : toast.tone === 'error' ? palette.danger : palette.textSecondary;
  const icon = toast.icon ?? (toast.tone === 'success' ? 'checkmark-circle' : toast.tone === 'error' ? 'alert-circle' : undefined);

  return (
    <Reanimated.View pointerEvents="none" style={[styles.toast, { bottom: insets.bottom + 92 }, style]}>
      {icon && <Ionicons name={icon} size={16} color={color} />}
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
    backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.35)' },
    center: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing.xxl,
    },
    card: {
      width: '100%',
      maxWidth: 340,
      paddingHorizontal: spacing.lg + 4,
      paddingTop: spacing.lg + 2,
      paddingBottom: spacing.sm,
      borderRadius: radius.xl,
      backgroundColor: p.surfaceOverlay,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.borderSubtle,
      elevation: 6,
      shadowColor: '#000',
      shadowOpacity: 0.18,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 4 },
    },
    heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    title: { flexShrink: 1, fontSize: fontSize.md + 1, fontWeight: '600', color: p.textPrimary },
    message: {
      fontSize: fontSize.sm + 0.5,
      lineHeight: 20,
      color: p.textSecondary,
      marginTop: spacing.sm - 2,
    },
    buttons: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'flex-end',
      marginTop: spacing.md,
      marginRight: -spacing.sm,
    },
    button: {
      height: 40,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      justifyContent: 'center',
    },
    buttonPressed: { backgroundColor: p.surfaceHover },
    buttonText: { fontSize: fontSize.sm + 1, fontWeight: '600' },
    primaryText: { color: p.accent },
    destructiveText: { color: p.danger },
    cancelText: { color: p.textSecondary, fontWeight: '500' },
    toast: {
      position: 'absolute',
      alignSelf: 'center',
      maxWidth: '86%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs + 2,
      paddingHorizontal: spacing.md + 2,
      paddingVertical: spacing.sm + 1,
      borderRadius: radius.full,
      backgroundColor: p.surfaceOverlay,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.borderSubtle,
      elevation: 4,
      shadowColor: '#000',
      shadowOpacity: 0.15,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 },
    },
    toastText: { color: p.textPrimary, fontSize: fontSize.sm, fontWeight: '500', flexShrink: 1 },
  });
