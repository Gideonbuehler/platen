import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Appearance, AppState, Platform, useColorScheme } from 'react-native';
import * as Battery from 'expo-battery';
import { api, ApiError, getServerUrl, isSignedIn } from './api';
import { getSettings, runBackup, syncLedgerFromServer } from './backup';
import { registerBackgroundBackup } from './backgroundTask';
import { syncPhoneAlbums } from './albumMirror';
import type { RunTrigger } from './backupLog';
import { checkSharedActivity, forgetNotifications, setUpNotifications } from './notifications';
import { runAutoSave } from './sharedSave';
import { isPluggedIn } from './nativeMedia';
import { dark, light, type Palette } from './theme';
import { DEFAULT_THEME, knownTheme, tintPalette } from './tint';
import { relockAll } from './unlocks';
import { stopWarmingThumbnails } from './thumbnailCache';
import { clearWidgets, refreshWidgets } from '../widgets/update';
import type { User } from '../types';

export type ThemeMode = 'system' | 'dark' | 'light';

interface SessionValue {
  user: User | null;
  serverUrl: string | null;
  loading: boolean;
  palette: Palette;
  /** The dark one, whatever the theme: for what lies over photos. */
  darkPalette: Palette;
  isDark: boolean;
  /** Light, dark, or as the phone is. For this phone. */
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  /** The colour theme (lib/tint). Kept with the account. */
  color: string;
  setColor: (color: string) => Promise<void>;
  signIn: (user: User) => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

/**
 * The signed-in account, kept on the phone so the app still opens as a
 * gallery when the server cannot be reached.
 */
const USER_KEY = 'platen.session.user';
const MODE_KEY = 'platen.theme.mode';
const COLOR_KEY = 'platen.theme.color';
/** The phone's albums are re-read at most this often from app opens. */
const MIRROR_INTERVAL = 2 * 60 * 1000;

async function loadSavedUser(): Promise<User | null> {
  try {
    const raw = await AsyncStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

function saveUser(user: User | null): void {
  const write = user ? AsyncStorage.setItem(USER_KEY, JSON.stringify(user)) : AsyncStorage.removeItem(USER_KEY);
  void write.catch(() => {});
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme();
  const [user, setUser] = useState<User | null>(null);
  const [serverUrl, setServerUrlState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [mode, setModeState] = useState<ThemeMode>('system');
  const [color, setColorState] = useState<string>(DEFAULT_THEME);
  const isDark = (mode === 'system' ? scheme : mode) !== 'light';
  const darkPalette = useMemo(() => tintPalette(dark, color), [color]);
  const palette = useMemo(
    () => (isDark ? darkPalette : tintPalette(light as unknown as Palette, color)),
    [isDark, darkPalette, color],
  );

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    // The keyboard and the system's own dialogs too.
    Appearance.setColorScheme(next === 'system' ? null : next);
    void AsyncStorage.setItem(MODE_KEY, next).catch(() => {});
  }, []);

  const showColor = useCallback((next: string) => {
    const known = knownTheme(next);
    setColorState(known);
    void AsyncStorage.setItem(COLOR_KEY, known).catch(() => {});
  }, []);
  const setColor = useCallback(
    async (next: string) => {
      showColor(next);
      const me = await api.saveTheme(next);
      saveUser(me);
    },
    [showColor],
  );
  // The one chosen on another device, or by whoever signs in here.
  const theirs = user?.theme;
  useEffect(() => {
    if (theirs) showColor(theirs);
  }, [theirs, showColor]);

  // Restore the session on launch.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const [savedMode, savedColor] = await Promise.all([
        AsyncStorage.getItem(MODE_KEY),
        AsyncStorage.getItem(COLOR_KEY),
      ]).catch(() => [null, null]);
      if (!cancelled) {
        if (savedMode === 'dark' || savedMode === 'light') setMode(savedMode);
        setColorState(knownTheme(savedColor));
      }

      const url = await getServerUrl();
      if (!cancelled) setServerUrlState(url);

      if (url && (await isSignedIn())) {
        try {
          const me = await api.me();
          saveUser(me);
          if (!cancelled) setUser(me);
        } catch (err) {
          // A refused token means signing in again; a stale one is cleared by
          // the API layer. Unreachable means offline: carry on as the last
          // signed-in account, so the phone's own photos can still be browsed.
          const refused = err instanceof ApiError && (err.status === 401 || err.status === 403);
          const saved = refused ? null : await loadSavedUser();
          if (!cancelled) setUser(saved);
        }
      }

      if (!cancelled) setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [setMode]);

  // Opening the app is the one moment we are guaranteed foreground time, so it
  // is also the most reliable point to sync. On iOS especially, this — not the
  // background task — is what actually keeps a library up to date.
  useEffect(() => {
    if (!user) return;

    let running = false;
    const sync = async (trigger: RunTrigger) => {
      if (running) return;
      // Shared albums: what is new, and photos to save by themselves.
      void checkSharedActivity();
      void runAutoSave();
      const settings = await getSettings();
      if (!settings.enabled) {
        // The photo widget is worth keeping fresh even without backup, and
        // the phone's albums still show what is in Platen.
        void refreshWidgets();
        void syncPhoneAlbums({ minIntervalMs: MIRROR_INTERVAL }).catch(() => 0);
        return;
      }

      running = true;
      try {
        await runBackup({ maxItems: 40, trigger });
      } catch {
        // Never surface a foreground sync failure as a crash; the Backup screen
        // shows the real state.
      } finally {
        running = false;
        void refreshWidgets();
        // With what was just backed up in them.
        void syncPhoneAlbums({ minIntervalMs: MIRROR_INTERVAL }).catch(() => 0);
      }
    };

    void sync('app-open');
    // Pushes registered (without asking again: that was at sign-in), and the
    // background task there for shared albums, backup on or off.
    void setUpNotifications(false);
    void registerBackgroundBackup().catch(() => {});

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sync('app-open');
    });
    // Plugging in while the app is open starts a backup that was waiting for
    // the charger, instead of leaving it until the app is next opened.
    // Battery events also come with every change in charge: only the moment
    // the plug goes in counts.
    let wasPlugged = isPluggedIn();
    const plugged = Battery.addBatteryStateListener(({ batteryState }) => {
      const now =
        isPluggedIn() ??
        (batteryState === Battery.BatteryState.CHARGING || batteryState === Battery.BatteryState.FULL);
      if (now && wasPlugged === false && AppState.currentState === 'active') void sync('plugged-in');
      wasPlugged = now;
    });
    return () => {
      subscription.remove();
      plugged.remove();
    };
  }, [user]);

  const signIn = useCallback(async (nextUser: User) => {
    saveUser(nextUser);
    setUser(nextUser);
    setServerUrlState(await getServerUrl());

    // A fresh install on an existing account: learn what the server already has
    // before uploading anything.
    await syncLedgerFromServer().catch(() => 0);

    await registerBackgroundBackup().catch(() => {});
    void setUpNotifications(true);
    void refreshWidgets({ newPhoto: true });
  }, []);

  const signOut = useCallback(async () => {
    stopWarmingThumbnails();
    relockAll();
    await forgetNotifications();
    await api.logout();
    await clearWidgets();
    saveUser(null);
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, serverUrl, loading, palette, darkPalette, isDark, mode, setMode, color, setColor, signIn, signOut }),
    [user, serverUrl, loading, palette, darkPalette, isDark, mode, setMode, color, setColor, signIn, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used inside <SessionProvider>');
  return context;
}

/** Label shown in the server's session list, so a lost phone is identifiable. */
export const deviceLabel = `${Platform.OS === 'ios' ? 'iPhone' : 'Android'} · Platen`;
