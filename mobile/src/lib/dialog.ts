import type { Ionicons } from '@expo/vector-icons';

/**
 * The app's own pop-ups, in place of the system's plain alert boxes.
 *
 * `showAlert` takes the same arguments as React Native's Alert.alert, so a
 * call reads the same, and adds an optional icon. They are drawn by
 * DialogHost (src/components/DialogHost.tsx), one at a time: one asked for
 * while another is open waits its turn.
 *
 * `showToast` is for news that needs no answer ("Saved", "Added to album").
 */

export type IconName = keyof typeof Ionicons.glyphMap;

export interface DialogButton {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
}

export interface DialogOptions {
  icon?: IconName;
  /** Colours the icon: red for something that cannot be taken back. */
  tone?: 'danger' | 'accent' | 'neutral';
  /** Tapping outside or Back dismisses it, as Cancel would. On by default. */
  cancelable?: boolean;
}

export interface Dialog extends DialogOptions {
  id: number;
  title: string;
  message?: string;
  buttons: DialogButton[];
}

export interface Toast {
  id: number;
  message: string;
  icon?: IconName;
  tone?: 'success' | 'error' | 'neutral';
}

let nextId = 1;
const dialogListeners = new Set<(dialog: Dialog) => void>();
const toastListeners = new Set<(toast: Toast) => void>();

export function showAlert(title: string, message?: string, buttons?: DialogButton[], options: DialogOptions = {}): void {
  const dialog: Dialog = {
    id: nextId++,
    title,
    message,
    buttons: buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }],
    cancelable: true,
    ...options,
  };
  dialogListeners.forEach((listener) => listener(dialog));
}

/** A problem worth reading: a dialog with the error's own words. */
export function showError(title: string, error: unknown): void {
  showAlert(title, error instanceof Error ? error.message : 'Something went wrong.', undefined, {
    icon: 'alert-circle-outline',
    tone: 'danger',
  });
}

export function showToast(message: string, options: Omit<Toast, 'id' | 'message'> = {}): void {
  const toast: Toast = { id: nextId++, message, ...options };
  toastListeners.forEach((listener) => listener(toast));
}

export function onDialog(listener: (dialog: Dialog) => void): () => void {
  dialogListeners.add(listener);
  return () => {
    dialogListeners.delete(listener);
  };
}

export function onToast(listener: (toast: Toast) => void): () => void {
  toastListeners.add(listener);
  return () => {
    toastListeners.delete(listener);
  };
}
