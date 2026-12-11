import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

/**
 * The photo viewer under a finger, as in the phone app: sideways pages to the
 * next photo, down puts the viewer away, and a tap shows or hides its controls.
 * Pinching, and dragging a photo that is zoomed in, are useZoomPan's.
 *
 * Touch only: with a mouse there are the arrows, the keys and the close button.
 * The finger moves the elements directly; React hears only what came of it.
 */

/** How far a finger wanders before it is a swipe rather than a tap. */
const SLOP = 9;
/** Room between two photos while swiping. */
export const PAGE_GAP = 20;
/** A video's own controls, along its bottom edge: a finger there is theirs. */
const VIDEO_CONTROLS = 72;
/** Two taps within this are a double tap, so a single one waits this long to count. */
const DOUBLE_TAP_MS = 260;

interface Options {
  /** The whole viewer: its backdrop and controls fade by the --away and --aside set on it (0 to 1). */
  viewer: React.RefObject<HTMLElement | null>;
  /** What the photos lie on, moved by the finger. */
  track: React.RefObject<HTMLElement | null>;
  zoomed: boolean;
  canPage: (by: 1 | -1) => boolean;
  onPage: (by: 1 | -1) => void;
  onClose: () => void;
  onTap: () => void;
  /** Where, on the screen. */
  onDoubleTap: (x: number, y: number) => void;
}

interface Drag {
  id: number;
  x: number;
  y: number;
  at: number;
  axis: 'x' | 'y' | 'none' | null;
  /** The last moves, for the speed it is let go at. */
  trail: { x: number; y: number; at: number }[];
}

export function useViewerSwipe(options: Options): {
  onPointerDown: (event: React.PointerEvent) => void;
  /** A finger has touched the viewer: draw the photos either side, so there is something to swipe to. */
  touched: boolean;
} {
  const [touched, setTouched] = useState(false);
  const latest = useRef(options);
  latest.current = options;

  const fingers = useRef(new Set<number>());
  const drag = useRef<Drag | null>(null);
  const settling = useRef(false);
  const tap = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  useEffect(() => () => clearTimeout(tap.current?.timer), []);

  const onPointerDown = useCallback((event: React.PointerEvent) => {
    if (event.pointerType === 'mouse') return;
    setTouched(true);

    const { viewer, track } = latest.current;
    const root = viewer.current;
    const strip = track.current;
    if (!root || !strip) return;

    const place = (x: number, y: number, scale: number, ms = 0) => {
      const still = ms === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      strip.style.transition = still ? 'none' : `transform ${ms}ms cubic-bezier(0.2, 0, 0, 1)`;
      strip.style.transform = x || y || scale !== 1 ? `translate3d(${x}px, ${y}px, 0) scale(${scale})` : '';
      return still ? 0 : ms;
    };
    /** How far gone the photo is: sideways, and downwards. */
    const fade = (aside: number, away: number) => {
      root.style.setProperty('--aside', String(Math.min(1, aside)));
      root.style.setProperty('--away', String(Math.min(1, away)));
    };
    const settle = () => {
      place(0, 0, 1, 260);
      root.classList.remove('is-dragging');
      fade(0, 0);
    };

    fingers.current.add(event.pointerId);
    // A second finger is a pinch: let go of whatever the first had started.
    if (fingers.current.size > 1) {
      if (drag.current?.axis) settle();
      drag.current = null;
    } else if (!settling.current) {
      const video = (event.target as Element).closest('video');
      const onControls = video && event.clientY > video.getBoundingClientRect().bottom - VIDEO_CONTROLS;
      drag.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        at: event.timeStamp,
        axis: onControls ? 'none' : null,
        trail: [],
      };
    }

    const width = () => strip.clientWidth + PAGE_GAP;

    const onMove = (move: PointerEvent) => {
      const current = drag.current;
      if (!current || move.pointerId !== current.id) return;
      const dx = move.clientX - current.x;
      const dy = move.clientY - current.y;
      if (!current.axis) {
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
        if (latest.current.zoomed) current.axis = 'none';
        else if (Math.abs(dx) >= Math.abs(dy)) current.axis = 'x';
        else current.axis = dy > 0 ? 'y' : 'none';
        if (current.axis !== 'none') root.classList.add('is-dragging');
      }
      current.trail.push({ x: move.clientX, y: move.clientY, at: move.timeStamp });
      if (current.trail.length > 5) current.trail.shift();

      if (current.axis === 'x') {
        // With nothing that way, it gives a little and pulls back.
        const free = latest.current.canPage(dx < 0 ? 1 : -1);
        place(free ? dx : dx * 0.28, 0, 1);
        if (free) fade(Math.abs(dx) / width(), 0);
      } else if (current.axis === 'y') {
        const gone = Math.max(0, dy) / window.innerHeight;
        place(dx * 0.7, Math.max(0, dy), 1 - Math.min(0.3, gone * 0.6));
        fade(0, gone * 2.2);
      }
    };

    const onUp = (up: PointerEvent) => {
      fingers.current.delete(up.pointerId);
      if (fingers.current.size === 0) {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      }
      const current = drag.current;
      if (!current || up.pointerId !== current.id) return;
      drag.current = null;

      if (!current.axis) {
        const tapped = up.type === 'pointerup' && up.timeStamp - current.at < 500;
        // A button, a link and what someone said have a click of their own,
        // and a tap on a video is the video's.
        if (!tapped || (up.target as Element).closest?.('button, a, video')) return;
        const before = tap.current;
        clearTimeout(before?.timer);
        if (before && Math.hypot(up.clientX - before.x, up.clientY - before.y) < 40) {
          tap.current = null;
          latest.current.onDoubleTap(up.clientX, up.clientY);
          return;
        }
        const timer = setTimeout(() => {
          tap.current = null;
          latest.current.onTap();
        }, DOUBLE_TAP_MS);
        tap.current = { timer, x: up.clientX, y: up.clientY };
        return;
      }
      if (current.axis === 'none') return;

      const dx = up.clientX - current.x;
      const dy = up.clientY - current.y;
      const first = current.trail[0];
      const ms = first ? Math.max(1, up.timeStamp - first.at) : 1;
      const speed = first ? { x: (up.clientX - first.x) / ms, y: (up.clientY - first.y) / ms } : { x: 0, y: 0 };

      if (up.type === 'pointerup' && current.axis === 'x') {
        const by = dx < 0 ? 1 : -1;
        const flicked = Math.abs(speed.x) > 0.35 && Math.sign(speed.x) === Math.sign(dx);
        const turnedBack = Math.abs(speed.x) > 0.35 && !flicked;
        if (latest.current.canPage(by) && !turnedBack && (flicked || Math.abs(dx) > strip.clientWidth * 0.3)) {
          settling.current = true;
          const wait = place(-by * width(), 0, 1, 240);
          fade(1, 0);
          setTimeout(() => {
            // The next photo takes the middle in the same frame the strip goes back to it.
            flushSync(() => latest.current.onPage(by));
            place(0, 0, 1);
            root.classList.remove('is-dragging');
            fade(0, 0);
            settling.current = false;
          }, wait);
          return;
        }
      }
      if (up.type === 'pointerup' && current.axis === 'y' && speed.y > -0.1 && (dy > 110 || speed.y > 0.5)) {
        settling.current = true;
        root.classList.remove('is-dragging');
        fade(0, 1);
        const wait = place(dx * 0.7, window.innerHeight, 0.7, 220);
        setTimeout(() => {
          settling.current = false;
          latest.current.onClose();
        }, wait);
        return;
      }
      settle();
    };

    if (fingers.current.size === 1) {
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    }
  }, []);

  return { onPointerDown, touched };
}
