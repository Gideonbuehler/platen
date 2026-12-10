import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

/**
 * Whether the photo viewer takes on each photo's colour (lib/ambient), or
 * stays plain black with the usual accent. On unless turned off in Settings;
 * remembered on the device.
 */

const KEY = 'platen.ambientViewer';

let enabled = true;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

void AsyncStorage.getItem(KEY)
  .then((raw) => {
    if (raw === null) return;
    const stored = raw !== 'off';
    if (stored !== enabled) {
      enabled = stored;
      emit();
    }
  })
  .catch(() => {});

export function setAmbientViewer(next: boolean): void {
  if (next === enabled) return;
  enabled = next;
  emit();
  void AsyncStorage.setItem(KEY, next ? 'on' : 'off').catch(() => {});
}

export function useAmbientViewer(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => enabled,
  );
}
