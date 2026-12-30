import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { isUnlocked, onUnlocksChange, relock } from './unlocks';

/** Out of the app for longer than this, and it locks again. */
const AWAY_MS = 60_000;

/** Whether this screen's album (or the secure folder) is open. Locks it again when the screen is left. */
export function useUnlocked(scope: string): boolean {
  const unlocked = useSyncExternalStore(onUnlocksChange, () => isUnlocked(scope));

  useEffect(() => {
    let left: number | null = null;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') left = Date.now();
      else if (state === 'active') {
        if (left !== null && Date.now() - left > AWAY_MS) relock(scope);
        left = null;
      }
    });
    return () => {
      subscription.remove();
      relock(scope);
    };
  }, [scope]);

  return unlocked;
}
