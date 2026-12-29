import { useEffect, useState } from 'react';

/** Travel before the dock changes, so a resting thumb does not make it twitch. */
const TRAVEL = 24;

/** Whether the dock is drawn in: it is while scrolling down, and opens on the way back up. */
export function useDock(): boolean {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    let turned = window.scrollY;
    let last = turned;
    const onScroll = () => {
      // Safari reports positions past either end while it bounces.
      const y = Math.max(0, Math.min(window.scrollY, document.documentElement.scrollHeight - window.innerHeight));
      if (y > last !== last > turned) turned = last;
      last = y;
      if (y < TRAVEL) setCompact(false);
      else if (Math.abs(y - turned) > TRAVEL) setCompact(y > turned);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return compact;
}
