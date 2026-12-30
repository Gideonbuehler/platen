/**
 * What has been opened with a password: locked albums by id, and `secure`, the
 * secure folder. In memory only, so closing the app locks everything, and
 * forgotten on leaving the screen (useUnlocked.ts).
 *
 * Kept free of React Native imports so it can be unit-tested.
 */
export const SECURE = 'secure';

const open = new Map<string, { token: string; until: number }>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

export function unlock(scope: string, answer: { token: string; expiresIn: number }): void {
  open.set(scope, { token: answer.token, until: Date.now() + answer.expiresIn * 1000 });
  changed();
}

export function relock(scope: string): void {
  if (open.delete(scope)) changed();
}

export function relockAll(): void {
  if (open.size === 0) return;
  open.clear();
  changed();
}

export const isUnlocked = (scope: string): boolean => (open.get(scope)?.until ?? 0) > Date.now();

export function onUnlocksChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Something locked is open, so what is on screen may be locked photos. */
export const anyUnlocked = (): boolean => open.size > 0;

const tokens = (): string => [...open.values()].map(({ token }) => token).join(',');

/** Sent with every request, so the server shows what was opened. */
export const unlockHeaders = (): Record<string, string> => (open.size > 0 ? { 'X-Platen-Unlock': tokens() } : {});

/** The same for addresses, where headers cannot be sent. */
export const unlockQuery = (): string => (open.size > 0 ? `&unlock=${encodeURIComponent(tokens())}` : '');

/** Locked photos are never written to the phone's image cache. */
export const imageCache = (): 'memory' | 'memory-disk' => (open.size > 0 ? 'memory' : 'memory-disk');
