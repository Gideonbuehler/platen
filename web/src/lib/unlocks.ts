import { useEffect, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { UnlockResponse } from '@platen/shared';

/**
 * What has been opened with a password: locked albums by id, and `secure`, the
 * secure folder. In this tab's memory only, and forgotten on leaving the page.
 */
export const SECURE = 'secure';

const open = new Map<string, { token: string; timer: ReturnType<typeof setTimeout> }>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

export function unlock(scope: string, { token, expiresIn }: UnlockResponse): void {
  clearTimeout(open.get(scope)?.timer);
  open.set(scope, { token, timer: setTimeout(() => relock(scope), expiresIn * 1000) });
  changed();
}

export function relock(scope: string): void {
  const entry = open.get(scope);
  if (!entry) return;
  clearTimeout(entry.timer);
  open.delete(scope);
  changed();
}

export function relockAll(): void {
  for (const scope of [...open.keys()]) relock(scope);
}

/** For the `X-Platen-Unlock` header, and `unlock` in media URLs. */
export const unlockTokens = (): string | null =>
  open.size === 0 ? null : [...open.values()].map(({ token }) => token).join(',');

export const moveToSecureQuestion = (count: number): string =>
  `Move ${count === 1 ? 'this photo' : `${count} photos`} to your secure folder? ` +
  `${count === 1 ? 'It leaves' : 'They leave'} every album and only show there, behind your account password.`;

/** This long out of sight, and it locks again. */
const AWAY_MS = 5 * 60_000;

/**
 * Whether the page's album (or the secure folder) is open. Locks it again, and
 * drops what was loaded of it, when the page is left.
 */
export function useUnlocked(scope: string): boolean {
  const queryClient = useQueryClient();
  const unlocked = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open.has(scope),
  );

  useEffect(() => {
    let away: ReturnType<typeof setTimeout> | undefined;
    const onVisibility = () => {
      clearTimeout(away);
      if (document.visibilityState === 'hidden') away = setTimeout(() => relock(scope), AWAY_MS);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      clearTimeout(away);
      relock(scope);
    };
  }, [scope]);

  useEffect(() => {
    if (!unlocked) return;
    return () => queryClient.removeQueries({ predicate: ({ queryKey }) => queryKey.includes(scope) });
  }, [unlocked, scope, queryClient]);

  return unlocked;
}
