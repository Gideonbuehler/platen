import { app } from 'electron';
import updater from 'electron-updater';

/** Where .github/workflows/desktop-release.yml puts new versions is set in package.json (build.publish). */
const { autoUpdater } = updater;

const FIRST_CHECK = 15_000;
const CHECK_EVERY = 4 * 60 * 60_000;
const IDLE_CHECK = 60_000;

export interface Updates {
  /** The version that is downloaded and waiting for a restart. */
  ready: () => string | null;
  install: () => Promise<void>;
}

/** Fetches new versions in the background, and installs them when nobody would notice. */
export function startUpdates(options: {
  /** No window open and nothing uploading. */
  isIdle: () => boolean;
  /** Whether this version was installed by itself before. If so it did not take, and trying again would go on forever. */
  triedBefore: (version: string) => boolean;
  onReady: () => void;
  /** Winds down the backup. */
  prepare: (version: string, byItself: boolean) => Promise<void>;
  /** The installer did not start, so carry on. */
  onFailed: () => void;
}): Updates {
  let ready: string | null = null;
  let installing = false;

  const install = async (byItself: boolean) => {
    if (!ready || installing) return;
    installing = true;
    await options.prepare(ready, byItself);
    // Without questions, and starting the app again afterwards.
    autoUpdater.quitAndInstall(true, true);
  };

  // Only the Windows version is published, and only an installed one can be replaced.
  if (app.isPackaged && process.platform === 'win32') {
    autoUpdater.logger = null;
    autoUpdater.on('update-downloaded', ({ version }) => {
      ready = version;
      options.onReady();
    });
    // Offline, most likely: the next check does it.
    autoUpdater.on('error', () => {
      if (!installing) return;
      installing = false;
      options.onFailed();
    });
    const check = () => void autoUpdater.checkForUpdates().catch(() => {});
    setTimeout(check, FIRST_CHECK);
    setInterval(check, CHECK_EVERY);
    setInterval(() => {
      if (ready && options.isIdle() && !options.triedBefore(ready)) void install(true);
    }, IDLE_CHECK);
  }
  return { ready: () => ready, install: () => install(false) };
}
