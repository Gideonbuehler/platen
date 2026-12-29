import type { AuthTokens } from '@platen/shared';

/**
 * What the desktop app's window offers this page (desktop/src/preload.cts).
 * The app backs folders up on a session of its own, made from this sign-in,
 * so that signing in once is enough.
 */
export interface DesktopBridge {
  /** What to call the computer if the backup still needs a session for this person, else null. */
  needsSession: (userId: string) => Promise<string | null>;
  giveSession: (userId: string, tokens: AuthTokens) => Promise<void>;
  signedOut: () => Promise<void>;
  openBackup: () => Promise<void>;
}

declare global {
  interface Window {
    platenDesktop?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined = typeof window === 'undefined' ? undefined : window.platenDesktop;
