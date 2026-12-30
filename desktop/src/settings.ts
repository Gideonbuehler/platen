import { app, safeStorage } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Session } from './engine/client.js';

export interface Settings {
  server: string | null;
  deviceId: string;
  folders: string[];
  paused: boolean;
  /** Whose photos these are. */
  userId: string | null;
  /** Encrypted by the system (DPAPI on Windows), so that no other account on the PC can read it. */
  session: string | null;
  /** Said once, the first time closing the window left the app running. */
  toldAboutTray: boolean;
  /** The last version that was installed without asking. */
  updateTried: string | null;
  /** The restart was asked for, so the window comes back after it. */
  reopen: boolean;
}

const path = () => join(app.getPath('userData'), 'settings.json');

export function loadSettings(): Settings {
  const fresh: Settings = {
    server: null,
    deviceId: `desktop-${randomUUID()}`,
    folders: [],
    paused: false,
    userId: null,
    session: null,
    toldAboutTray: false,
    updateTried: null,
    reopen: false,
  };
  try {
    return { ...fresh, ...(JSON.parse(readFileSync(path(), 'utf8')) as Partial<Settings>) };
  } catch {
    return fresh;
  }
}

export function saveSettings(settings: Settings): void {
  writeFileSync(`${path()}.new`, JSON.stringify(settings, null, 2), { mode: 0o600 });
  renameSync(`${path()}.new`, path());
}

/** Null where the system offers no encryption: then the window hands over a session each time. */
export function sealSession(session: Session): string | null {
  return safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(JSON.stringify(session)).toString('base64') : null;
}

export function openSession(sealed: string | null): Session | null {
  if (!sealed) return null;
  try {
    return JSON.parse(safeStorage.decryptString(Buffer.from(sealed, 'base64'))) as Session;
  } catch {
    return null;
  }
}
