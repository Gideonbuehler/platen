import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { getAccessToken, getServerUrl } from './api';
import type { MediaAuth } from './mediaSource';

/**
 * The server address and a current token, shared by every screen that shows
 * media, and kept fresh while any of them is open.
 *
 * getAccessToken() refreshes a token about to expire, so checking every 30
 * seconds, and whenever the app returns to the foreground, means a screen left
 * open for hours never asks with a dead one. Screens re-render only when the
 * token actually changes, and since the image cache key leaves the token out
 * (see mediaSource.ts), that costs no downloads.
 */

const CHECK_MS = 30_000;

let current: MediaAuth | null = null;
const listeners = new Set<() => void>();
let inFlight: Promise<void> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let appState: { remove: () => void } | null = null;

export function refreshMediaAuth(): Promise<void> {
  inFlight ??= (async () => {
    try {
      const [base, token] = await Promise.all([getServerUrl(), getAccessToken()]);
      const next = base && token ? { base, token } : null;
      if (next?.base !== current?.base || next?.token !== current?.token) {
        current = next;
        listeners.forEach((listener) => listener());
      }
    } catch {
      // Offline: keep the last good value and try again on the next tick.
      // Started offline, with no good value yet: the address alone is enough
      // for images already in the cache (the cache key leaves the token out),
      // so the gallery can still show the server photos it has seen.
      if (!current) {
        const base = await getServerUrl().catch(() => null);
        if (base) {
          current = { base, token: '' };
          listeners.forEach((listener) => listener());
        }
      }
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!timer) {
    timer = setInterval(() => void refreshMediaAuth(), CHECK_MS);
    appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshMediaAuth();
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
      appState?.remove();
      appState = null;
    }
  };
}

/** The latest address and token, outside a component; null until first read. */
export function currentMediaAuth(): MediaAuth | null {
  return current;
}

export function useMediaAuth(): MediaAuth | null {
  const auth = useSyncExternalStore(subscribe, () => current);
  useEffect(() => {
    void refreshMediaAuth();
  }, []);
  return auth;
}

/** For an image's onError: a refused request is usually an expired token. */
let lastRetry = 0;
export function retryMediaAuth(): void {
  const now = Date.now();
  if (now - lastRetry < 5_000) return;
  lastRetry = now;
  void refreshMediaAuth();
}
