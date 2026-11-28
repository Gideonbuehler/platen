import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { clampColumns, DEFAULT_COLUMNS } from './gridColumns';

/**
 * Photos per row, shared by every grid in the app and remembered on the device.
 * A pinch on any grid and the choice in Settings both write here.
 */

const KEY = 'platen.gridColumns';

let columns = DEFAULT_COLUMNS;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

void AsyncStorage.getItem(KEY)
  .then((raw) => {
    if (raw === null) return;
    const stored = clampColumns(Number(raw));
    if (stored !== columns) {
      columns = stored;
      emit();
    }
  })
  .catch(() => {});

export function setGridColumns(next: number): void {
  const clamped = clampColumns(next);
  if (clamped === columns) return;
  columns = clamped;
  emit();
  void AsyncStorage.setItem(KEY, String(clamped)).catch(() => {});
}

export function useGridColumns(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => columns,
  );
}
