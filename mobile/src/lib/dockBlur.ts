import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

/**
 * Whether the dock really blurs what is behind it on Android (iOS always
 * does). On unless turned off in Settings; remembered on the device.
 *
 * Expo's Android blur is experimental: it draws the whole screen again, off
 * screen, for every frame it blurs. Should that ever bring the app down, it
 * must not do so again each time the app opens: while the blur is new on
 * screen the setting reads `trying`, and an app that starts up to find that
 * still there takes it that the last run did not survive it. Twice running,
 * and it is turned off; once can be the app put away or reloaded early.
 */

const KEY = 'platen.dockBlur.2';
/** Up for this long, it works. */
const PROVEN_MS = 8000;

let enabled = false;
let failedOnce = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const store = (value: 'on' | 'off' | 'trying' | 'trying again') => AsyncStorage.setItem(KEY, value).catch(() => {});

if (Platform.OS === 'android') {
  void AsyncStorage.getItem(KEY)
    .then((raw) => {
      failedOnce = raw === 'trying';
      if (raw === 'trying again') void store('off');
      else if (raw !== 'off') {
        enabled = true;
        emit();
      }
    })
    .catch(() => {});
}

export function setDockBlur(next: boolean): void {
  if (next === enabled) return;
  enabled = next;
  emit();
  void store(next ? 'on' : 'off');
}

export function useDockBlur(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => enabled,
  );
}

let proven = false;

/** Marks the blur as being tried while it is first on screen, and as working once it has been. */
export function useDockBlurTrial(showing: boolean): void {
  useEffect(() => {
    if (!showing || proven) return;
    void store(failedOnce ? 'trying again' : 'trying');
    const survived = () => {
      if (proven) return;
      proven = true;
      if (enabled) void store('on');
    };
    const timer = setTimeout(survived, PROVEN_MS);
    // Put away before then is not a crash.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') survived();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
      if (!proven && enabled) void store('on');
    };
  }, [showing]);
}
