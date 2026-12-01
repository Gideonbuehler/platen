import { useSyncExternalStore } from 'react';
import type { ImageSource } from 'expo-image';
import { Easing } from 'react-native-reanimated';

/**
 * Opening a photo from the grid, and closing it again, as one movement: the
 * tapped thumbnail grows out of its place in the grid to fill the screen, and
 * on the way back the photo shrinks into its tile.
 *
 * The photo that moves is drawn by ZoomOverlay (src/components/ZoomOverlay),
 * above every screen; the grid and the viewer only say where it starts and
 * ends. The viewer route has no animation of its own: it appears under the
 * overlay once the photo has grown. On closing it stays, see-through, while
 * the photo shrinks and its own backdrop fades in step, and goes once both
 * are done, so nothing on screen changes at the moment it leaves.
 */

/** How long closing takes, and its curve: decelerating all the way into the tile. */
export const CLOSE_MS = 300;
export const CLOSE_EASING = Easing.bezier(0.2, 0, 0, 1);

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ZoomJob =
  | {
      kind: 'open';
      id: number;
      /** The full-screen version, drawn as soon as it has loaded. */
      source: ImageSource;
      /** The tile's own thumbnail, already in memory: shown until `source` arrives. */
      placeholder?: ImageSource;
      /** The tile to leave empty while its photo is in flight, from the moment the photo is drawn. */
      hideId?: string;
      from: Rect;
      to: Rect;
      /** Once the photo fills the screen: show the viewer under it. */
      onExpanded: () => void;
    }
  | {
      kind: 'close';
      id: number;
      source: ImageSource;
      from: Rect;
      /** The tile to land in, or null to fade away where it is. */
      to: Rect | null;
      /** The moving photo is drawn over the viewer's: it can hide its own and start fading. */
      onShown: () => void;
      /** The photo has landed (or faded): the viewer can go. */
      onDone: () => void;
    };

let nextId = 1;
const jobListeners = new Set<(job: ZoomJob) => void>();
const readyListeners = new Set<() => void>();

export function onZoomJob(listener: (job: ZoomJob) => void): () => void {
  jobListeners.add(listener);
  return () => {
    jobListeners.delete(listener);
  };
}

export function onViewerReady(listener: () => void): () => void {
  readyListeners.add(listener);
  return () => {
    readyListeners.delete(listener);
  };
}

/** Grows a thumbnail into the full-screen photo; `onExpanded` opens the viewer. */
export function zoomOpen(job: Omit<Extract<ZoomJob, { kind: 'open' }>, 'kind' | 'id'>): void {
  openedByZoom = true;
  jobListeners.forEach((listener) => listener({ kind: 'open', id: nextId++, ...job }));
}

/** The viewer is showing its photo: the overlay can step aside. */
export function zoomReady(): void {
  readyListeners.forEach((listener) => listener());
}

/** Shrinks the viewer's photo back into its tile (or fades it, without one). */
export function zoomClose(job: Omit<Extract<ZoomJob, { kind: 'close' }>, 'kind' | 'id'>): void {
  jobListeners.forEach((listener) => listener({ kind: 'close', id: nextId++, ...job }));
}

// --- whether the viewer was opened this way ------------------------------------

let openedByZoom = false;

/** True once, for a viewer opened by `zoomOpen`; a viewer opened any other way fades itself in. */
export function takeOpenedByZoom(): boolean {
  const was = openedByZoom;
  openedByZoom = false;
  return was;
}

// --- whose coordinates -----------------------------------------------------------

/**
 * Where the overlay's own top-left corner is, by `measureInWindow`.
 *
 * Android's `measureInWindow` can report positions offset by about the status
 * bar's height, while the overlay draws from the very top of the screen. A
 * tile's measured position used as-is put the photo that much above its tile,
 * so it landed short and then jumped down. Measuring the overlay the same way
 * and taking the difference cancels whatever offset the phone applies.
 */
let overlayOrigin = { x: 0, y: 0 };

export function setOverlayOrigin(origin: { x: number; y: number }): void {
  overlayOrigin = origin;
}

/** A rectangle from `measureInWindow`, in the overlay's own coordinates. */
export function fromWindow(rect: Rect): Rect {
  return { ...rect, x: rect.x - overlayOrigin.x, y: rect.y - overlayOrigin.y };
}

// --- where a photo's tile is ------------------------------------------------------

type Locator = (id: string) => Promise<Rect | null>;
let locator: Locator | null = null;

/** The grid that opened the viewer says where each of its tiles is, scrolling one into view if need be. */
export function setTileLocator(next: Locator | null): void {
  locator = next;
}

export function clearTileLocator(owner: Locator): void {
  if (locator === owner) locator = null;
}

export function locateTile(id: string): Promise<Rect | null> {
  return locator ? locator(id).catch(() => null) : Promise.resolve(null);
}

// --- the tile the photo is in flight from, hidden meanwhile --------------------------

let hidden: string | null = null;
const hiddenListeners = new Set<() => void>();

export function setHiddenTile(id: string | null): void {
  if (hidden === id) return;
  hidden = id;
  hiddenListeners.forEach((listener) => listener());
}

const subscribeHidden = (listener: () => void) => {
  hiddenListeners.add(listener);
  return () => {
    hiddenListeners.delete(listener);
  };
};

/**
 * Whether this one tile is standing empty. A tile asks about itself, so only
 * the two tiles whose answer changes re-render, not every row of the grid.
 */
export function useIsHiddenTile(id: string): boolean {
  const snapshot = () => hidden === id;
  return useSyncExternalStore(subscribeHidden, snapshot, snapshot);
}

// --- the shape of each photo, as its thumbnail showed it ------------------------------

const aspects = new Map<string, number>();

/** Width over height of a photo as drawn (rotation applied), learned when its thumbnail loads. */
export function rememberAspect(id: string, width: number, height: number): void {
  if (width > 0 && height > 0) aspects.set(id, width / height);
}

export function aspectOf(id: string, fallbackWidth?: number | null, fallbackHeight?: number | null): number {
  return aspects.get(id) ?? (fallbackWidth && fallbackHeight ? fallbackWidth / fallbackHeight : 1);
}

/** Where a photo of this shape sits when it fills a screen this size. */
export function fitRect(aspect: number, screenWidth: number, screenHeight: number): Rect {
  const width = Math.min(screenWidth, screenHeight * aspect);
  const height = width / aspect;
  return { x: (screenWidth - width) / 2, y: (screenHeight - height) / 2, width, height };
}
