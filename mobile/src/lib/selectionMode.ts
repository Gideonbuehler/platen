import { useSyncExternalStore } from 'react';

/**
 * Whether any grid is selecting photos. The tab bar slides away while one is,
 * and the selection bar takes its place, as in a gallery app.
 */
const selecting = new Set<string>();
const listeners = new Set<() => void>();

export function setGridSelecting(gridId: string, on: boolean): void {
  const had = selecting.has(gridId);
  if (on === had) return;
  if (on) selecting.add(gridId);
  else selecting.delete(gridId);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => selecting.size > 0;

export function useAnyGridSelecting(): boolean {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
