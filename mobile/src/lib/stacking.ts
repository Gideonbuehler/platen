import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

/**
 * Whether Photos stacks lookalikes, remembered on the device (on unless
 * turned off in Settings), and word that the stacks changed, so Photos asks
 * the server for them again.
 */

const KEY = 'platen.stackLookalikes';

let enabled = true;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

void AsyncStorage.getItem(KEY)
  .then((raw) => {
    if (raw === null) return;
    const stored = raw !== 'false';
    if (stored !== enabled) {
      enabled = stored;
      emit();
    }
  })
  .catch(() => {});

export function setStacking(next: boolean): void {
  if (next === enabled) return;
  enabled = next;
  emit();
  void AsyncStorage.setItem(KEY, String(next)).catch(() => {});
}

export function useStacking(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => enabled,
  );
}

const changeListeners = new Set<() => void>();

/** A photo was taken out of its stack: whoever shows stacks fetches them again. */
export function announceStacksChanged(): void {
  changeListeners.forEach((listener) => listener());
}

export function onStacksChanged(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}
