import { makeMutable, useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';

/**
 * Whether the dock (GlassTabBar) is drawn small: 1 while a tab's content is
 * scrolled down through, 0 at the top or as soon as it is scrolled back up.
 * Shared, so scrolling sets it on the UI thread without a render.
 */
export const dockCompact = makeMutable(0);

/** Which tab is showing, by its place in the dock, gliding from one to the next. */
export const tabAt = makeMutable(0);

/** Moves smaller than this are a finger resting, not a direction. */
const MOVED = 3;
/** Never small this close to the top. */
const TOP = 40;

export function dockFollows(now: number, before: number): void {
  'worklet';
  const next = now < TOP ? 0 : now - before > MOVED ? 1 : before - now > MOVED ? 0 : dockCompact.value;
  if (next !== dockCompact.value) dockCompact.value = next;
}

/** For a tab's own scroll view: a Reanimated one, given this as its `onScroll`. */
export function useDockScroll() {
  const last = useSharedValue(0);
  return useAnimatedScrollHandler((event) => {
    dockFollows(event.contentOffset.y, last.value);
    last.value = event.contentOffset.y;
  });
}
