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
import { AppState, Platform, useColorScheme } from 'react-native';
import { api, ApiError, getServerUrl, isSignedIn } from './api';
import { getSettings, runBackup, syncLedgerFromServer } from './backup';
import { registerBackgroundBackup } from './backgroundTask';
import { dark, light, type Palette } from './theme';
import { stopWarmingThumbnails } from './thumbnailCache';
import { clearWidgets, refreshWidgets } from '../widgets/update';
import type { User } from '../types';

interface SessionValue {
  user: User | null;
  serverUrl: string | null;
  loading: boolean;
  palette: Palette;
  isDark: boolean;
  signIn: (user: User) => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

/**
 * The signed-in account, kept on the phone so the app still opens as a
 * gallery when the server cannot be reached.
 */
const USER_KEY = 'platen.session.user';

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

  const isDark = scheme !== 'light';
  const palette = isDark ? dark : (light as unknown as Palette);

  // Restore the session on launch.
  useEffect(() => {
    let cancelled = false;

    (async () => {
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
  }, []);

  // Opening the app is the one moment we are guaranteed foreground time, so it
  // is also the most reliable point to sync. On iOS especially, this — not the
  // background task — is what actually keeps a library up to date.
  useEffect(() => {
    if (!user) return;

    let running = false;
    const sync = async () => {
      if (running) return;
      const settings = await getSettings();
      if (!settings.enabled) {
        // The photo widget is worth keeping fresh even without backup.
        void refreshWidgets();
        return;
      }

      running = true;
      try {
        await runBackup({ maxItems: 40 });
      } catch {
        // Never surface a foreground sync failure as a crash; the Backup screen
        // shows the real state.
      } finally {
        running = false;
        void refreshWidgets();
      }
    };

    void sync();

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sync();
    });
    return () => subscription.remove();
  }, [user]);

  const signIn = useCallback(async (nextUser: User) => {
    saveUser(nextUser);
    setUser(nextUser);
    setServerUrlState(await getServerUrl());

    // A fresh install on an existing account: learn what the server already has
    // before uploading anything.
    await syncLedgerFromServer().catch(() => 0);

    const settings = await getSettings();
    if (settings.enabled) await registerBackgroundBackup().catch(() => {});
    void refreshWidgets({ newPhoto: true });
  }, []);

  const signOut = useCallback(async () => {
    stopWarmingThumbnails();
    await api.logout();
    await clearWidgets();
    saveUser(null);
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, serverUrl, loading, palette, isDark, signIn, signOut }),
    [user, serverUrl, loading, palette, isDark, signIn, signOut],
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
