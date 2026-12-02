import { useSyncExternalStore } from 'react';
import type { ImageSource } from 'expo-image';
import { Easing } from 'react-native-reanimated';

/**
 * Opening a photo from the grid, and closing it again, as one movement: the
 * tapped thumbnail grows out of its place in the grid to fill the screen, and
 * on the way back the photo shrinks into its tile.
 *
 * The viewer flies the photo itself (src/components/FlyingPhoto.tsx). It is a
 * see-through screen over the grid, so the grid stays in view behind the
 * photo while it moves, and everything that moves is on one screen, drawn in
 * a fixed order. An earlier version flew it in a layer above every screen and
 * handed over to the viewer at each end, and on Android the moment of that
 * hand-over could show a frame of neither: the flash.
 *
 * The grid's part is to say where a tile is (setTileLocator), and to leave
 * the viewer what it needs to open a photo from its tile (setOpening).
 */

export const OPEN_MS = 300;
export const OPEN_EASING = Easing.bezier(0.3, 0, 0, 1);
/** How long closing takes, and its curve: decelerating all the way into the tile. */
export const CLOSE_MS = 260;
export const CLOSE_EASING = Easing.bezier(0.2, 0, 0, 1);

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// --- a photo being opened from its tile -------------------------------------------

export interface Opening {
  id: string;
  /** The tile, by measureInWindow: the viewer converts it into its own coordinates. */
  tile: Rect;
  /** The full-screen version. */
  source: ImageSource;
  /** The tile's own thumbnail, already in memory: drawn first, so the photo never starts blank. */
  placeholder?: ImageSource;
}

let opening: Opening | null = null;

/** Left by the grid just before it opens the viewer. */
export function setOpening(next: Opening): void {
  opening = next;
}

/** Taken by the viewer, once: a viewer opened any other way finds none and fades in. */
export function takeOpening(id: string): Opening | null {
  const found = opening && opening.id === id ? opening : null;
  opening = null;
  return found;
}

// --- where the viewer's corner is ------------------------------------------------------

/**
 * The viewer's top-left corner by measureInWindow, as last measured. The
 * viewer always fills the window, so it is the same each time it opens: the
 * next one starts its photo moving with this at once, rather than a frame or
 * two later when its own measurement comes back.
 */
let viewerOrigin: { x: number; y: number } | null = null;

export function rememberViewerOrigin(origin: { x: number; y: number }): void {
  viewerOrigin = origin;
}

export function lastViewerOrigin(): { x: number; y: number } | null {
  return viewerOrigin;
}

/** A rectangle measured with measureInWindow, relative to a view whose own corner was measured the same way. */
export function relativeTo(rect: Rect, origin: { x: number; y: number }): Rect {
  return { ...rect, x: rect.x - origin.x, y: rect.y - origin.y };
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

// --- opening whatever is tapped in the grid ---------------------------------------

type Opener = (x: number, y: number) => boolean;
let opener: Opener | null = null;

/**
 * The grid behind the viewer opens the photo at a point on screen (window
 * coordinates, by measureInWindow). For taps the viewer takes while it is
 * closing: it is still on top then, and touches never reach the grid.
 */
export function setTileOpener(next: Opener | null): void {
  opener = next;
}

export function clearTileOpener(owner: Opener): void {
  if (opener === owner) opener = null;
}

/** True when there was a photo there to open. */
export function openTileAt(x: number, y: number): boolean {
  return opener ? opener(x, y) : false;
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
