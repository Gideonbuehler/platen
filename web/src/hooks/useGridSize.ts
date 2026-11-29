import { useCallback, useSyncExternalStore } from 'react';

/**
 * How big the photo grid's tiles are, remembered per browser.
 *
 * A module-level store rather than a context: every grid on every page reads
 * the same value, the header control and a pinch on the grid both write it,
 * and nothing else in the tree needs to re-render when it changes.
 */

/** Multipliers on the grid's responsive row height, smallest first. */
export const GRID_SCALES = [0.55, 0.75, 1, 1.35, 1.8] as const;
export const GRID_SIZE_LABELS = ['Smallest', 'Small', 'Medium', 'Large', 'Largest'] as const;
const DEFAULT_LEVEL = 2;
const STORAGE_KEY = 'platen.gridSize';

const clamp = (level: number) => Math.max(0, Math.min(GRID_SCALES.length - 1, Math.round(level)));

function readStored(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== null && Number.isFinite(Number(raw))) return clamp(Number(raw));
  } catch {
    /* storage disabled */
  }
  return DEFAULT_LEVEL;
}

let level = readStored();
const listeners = new Set<() => void>();

function setLevel(next: number): void {
  const clamped = clamp(next);
  if (clamped === level) return;
  level = clamped;
  try {
    localStorage.setItem(STORAGE_KEY, String(level));
  } catch {
    /* the change still applies for this visit */
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useGridSize() {
  const current = useSyncExternalStore(subscribe, () => level);
  const zoomIn = useCallback(() => setLevel(level + 1), []);
  const zoomOut = useCallback(() => setLevel(level - 1), []);
  return {
    level: current,
    scale: GRID_SCALES[current]!,
    label: GRID_SIZE_LABELS[current]!,
    setLevel,
    zoomIn,
    zoomOut,
    canZoomIn: current < GRID_SCALES.length - 1,
    canZoomOut: current > 0,
  };
}
