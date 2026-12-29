import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  session as electronSession,
  shell,
  Tray,
  type IpcMainInvokeEvent,
} from 'electron';
import { watch, type FSWatcher } from 'node:fs';
import { hostname } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serverAddress } from './engine/address.js';
import { Backup, type BackupStatus } from './engine/backup.js';
import { Client, toSession, type Session, type Tokens } from './engine/client.js';
import { Ledger } from './engine/ledger.js';
import { loadSettings, openSession, saveSettings, sealSession, type Settings } from './settings.js';
import { startUpdates, type Updates } from './updates.js';

const ROOT = join(import.meta.dirname, '..');
const UI = join(ROOT, 'ui');
const UI_URL = pathToFileURL(UI + sep).href;
const HIDDEN = '--hidden';
/** The installer starts the app with this after an update. */
const UPDATED = '--updated';

let settings: Settings;
let session: Session | null = null;
let client: Client | null = null;
let backup: Backup;
let ledger: Ledger;
let mainWindow: BrowserWindow | null = null;
let backupWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
/** The backup has been wound down, so quitting need not wait. */
let woundDown = false;
let updates: Updates;

// --- backup -------------------------------------------------------------------

function useSession(next: Session | null): void {
  session = next;
  settings.session = next && sealSession(next);
  if (!next) settings.userId = null;
  saveSettings(settings);
}

async function applyBackup(): Promise<void> {
  client =
    session && settings.server
      ? new Client(settings.server, session, (next) => {
          useSession(next);
          changed();
        })
      : null;
  watchFolders();
  await backup.configure({ folders: settings.folders, client, paused: settings.paused });
}

let watchers: FSWatcher[] = [];
let nudge: ReturnType<typeof setTimeout> | null = null;

/** A hint that something changed; the backup also looks by itself every so often. */
function watchFolders(): void {
  for (const watcher of watchers) watcher.close();
  watchers = [];
  if (!client || settings.paused) return;
  for (const folder of settings.folders) {
    try {
      const watcher = watch(folder, { recursive: true }, () => {
        // Copying a card's worth of photos makes thousands of these.
        nudge ??= setTimeout(() => {
          nudge = null;
          backup.look();
        }, 12_000);
      });
      watcher.on('error', () => watcher.close());
      watchers.push(watcher);
    } catch {
      // Not plugged in, or a drive that cannot be watched.
    }
  }
}

let blocker: number | null = null;
let lastState: BackupStatus['state'] = 'idle';

function onStatus(status: BackupStatus): void {
  const busy = status.state === 'uploading';
  // The PC may turn its screen off, but not go to sleep halfway.
  if (busy && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!busy && blocker !== null) {
    powerSaveBlocker.stop(blocker);
    blocker = null;
  }
  if (status.state !== lastState) {
    if (status.state === 'stuck' && settings.session) {
      notify('Folder backup has stopped', status.problem ?? 'Open Platen to see why.');
    }
    lastState = status.state;
    refreshTray();
  }
  changed();
}

function notify(title: string, body: string): void {
  if (!Notification.isSupported()) return;
  const notice = new Notification({ title, body, icon: join(ROOT, 'assets', 'icon.png') });
  notice.on('click', () => openBackupWindow());
  notice.show();
}

let changeTimer: ReturnType<typeof setTimeout> | null = null;
/** Tells the backup page, a few times a second at most. */
function changed(): void {
  changeTimer ??= setTimeout(() => {
    changeTimer = null;
    tray?.setToolTip(`Platen: ${describe()}`.slice(0, 120));
    if (backupWindow && !backupWindow.isDestroyed()) backupWindow.webContents.send('app:changed');
  }, 250);
}

function describe(): string {
  const { state, done, total } = backup.status;
  if (settings.folders.length === 0) return 'no folders backed up';
  return {
    idle: 'folders are backed up',
    looking: 'looking for new photos',
    uploading: `uploading ${done.toLocaleString()} of ${total.toLocaleString()}`,
    waiting: 'waiting for the server',
    paused: 'folder backup is paused',
    'signed-out': 'sign in to back up',
    stuck: 'folder backup has stopped',
  }[state];
}

// --- windows ------------------------------------------------------------------

const webPreferences = {
  preload: join(import.meta.dirname, 'preload.cjs'),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
};

/** Keeps a window on the server's pages or the app's own; anything else opens in the browser. */
function keepHome(window: BrowserWindow): void {
  const isHome = (url: string) => url.startsWith(UI_URL) || (settings.server !== null && originOf(url) === settings.server);
  const leave = (url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  };
  window.webContents.setWindowOpenHandler(({ url }) => {
    leave(url);
    return { action: 'deny' };
  });
  for (const name of ['will-navigate', 'will-redirect'] as const) {
    window.webContents.on(name as 'will-navigate', (event) => {
      if (isHome(event.url)) return;
      event.preventDefault();
      if (name === 'will-navigate') leave(event.url);
    });
  }
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function openMain(): void {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  const window = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 380,
    minHeight: 520,
    backgroundColor: '#08070d',
    icon: join(ROOT, 'assets', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences,
  });
  mainWindow = window;
  keepHome(window);
  window.once('ready-to-show', () => window.show());
  window.on('closed', () => (mainWindow = null));
  window.webContents.on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
    // -3 is a load given up for another one.
    if (isMainFrame && code !== -3 && !url.startsWith(UI_URL)) void window.loadFile(join(UI, 'connect.html'), { hash: 'lost' });
  });
  loadHome();
}

function loadHome(): void {
  if (!mainWindow) return;
  if (settings.server) void mainWindow.loadURL(settings.server).catch(() => {});
  else void mainWindow.loadFile(join(UI, 'connect.html'));
}

function openBackupWindow(): void {
  if (backupWindow) {
    backupWindow.show();
    backupWindow.focus();
    return;
  }
  backupWindow = new BrowserWindow({
    width: 560,
    height: 720,
    minWidth: 420,
    minHeight: 480,
    title: 'Folder backup',
    backgroundColor: '#08070d',
    icon: join(ROOT, 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences,
  });
  keepHome(backupWindow);
  backupWindow.on('closed', () => (backupWindow = null));
  void backupWindow.loadFile(join(UI, 'backup.html'));
}

function refreshTray(): void {
  if (!tray) {
    const icon = nativeImage.createFromPath(join(ROOT, 'assets', 'tray.png'));
    icon.addRepresentation({ scaleFactor: 2, dataURL: nativeImage.createFromPath(join(ROOT, 'assets', 'tray@2x.png')).toDataURL() });
    tray = new Tray(icon);
    tray.on('click', openMain);
  }
  tray.setToolTip(`Platen: ${describe()}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Platen', click: openMain },
      { label: 'Folder backup…', click: openBackupWindow },
      {
        label: 'Pause backup',
        type: 'checkbox',
        checked: settings.paused,
        enabled: settings.folders.length > 0,
        click: () => void setPaused(!settings.paused),
      },
      ...(updates?.ready() ? [{ label: 'Restart to update', click: () => void updates.install() }] : []),
      { type: 'separator' },
      { label: 'Quit Platen', click: () => app.quit() },
    ]),
  );
}

async function setPaused(paused: boolean): Promise<void> {
  settings.paused = paused;
  saveSettings(settings);
  await applyBackup();
  refreshTray();
}

// --- what the pages may ask ------------------------------------------------------

/** From the app's own pages only. */
function local(channel: string, handler: (...args: never[]) => unknown): void {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (!event.senderFrame?.url.startsWith(UI_URL)) throw new Error('Not allowed');
    return handler(...(args as never[]));
  });
}

/** From the server's pages in the main window only. */
function web(channel: string, handler: (...args: never[]) => unknown): void {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    const frame = event.senderFrame;
    const ours =
      event.sender === mainWindow?.webContents && frame !== null && frame === event.sender.mainFrame && frame.origin === settings.server;
    if (!ours) throw new Error('Not allowed');
    return handler(...(args as never[]));
  });
}

function startsWithSystem(): boolean {
  return app.getLoginItemSettings({ args: [HIDDEN] }).openAtLogin;
}
function setStartup(on: boolean): void {
  // From source it would register plain Electron.
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: on, args: [HIDDEN] });
}

/** Signs the backup out, for another person or server. */
async function dropSession(): Promise<void> {
  const before = client;
  useSession(null);
  await applyBackup();
  await before?.signOut();
}

function setUpPages(): void {
  local('app:state', () => ({
    server: settings.server,
    folders: settings.folders,
    paused: settings.paused,
    signedIn: session !== null,
    startup: startsWithSystem(),
    canStartup: app.isPackaged,
    version: app.getVersion(),
    update: updates.ready(),
    status: { ...backup.status, failed: backup.status.failed.slice(0, 100), failedCount: backup.status.failed.length },
  }));
  local('app:connect', async (typed: string) => {
    const address = serverAddress(String(typed));
    if (!address) return 'That does not look like an address. Try something like http://192.168.1.10:2283';
    try {
      const response = await fetch(`${address}/api/server/info`, { signal: AbortSignal.timeout(10_000) });
      const info = (await response.json()) as { apiVersion?: unknown };
      if (!response.ok || info.apiVersion === undefined) return 'Something answered there, but it is not Platen.';
    } catch {
      return 'Nothing answered at that address. Check it, and that this PC is on the same network.';
    }
    if (address !== settings.server) {
      if (session) await dropSession();
      // Another server has none of what the last one was sent.
      await ledger.clear();
      settings.server = address;
      saveSettings(settings);
      await applyBackup();
    }
    openMain();
    loadHome();
    return null;
  });
  local('app:retry', () => loadHome());
  local('app:change-server', () => {
    openMain();
    void mainWindow?.loadFile(join(UI, 'connect.html'));
  });
  local('app:add-folder', async () => {
    const options = {
      title: 'Choose folders to back up',
      buttonLabel: 'Back up',
      properties: ['openDirectory', 'multiSelections'] as ('openDirectory' | 'multiSelections')[],
    };
    const { filePaths } = backupWindow ? await dialog.showOpenDialog(backupWindow, options) : await dialog.showOpenDialog(options);
    if (filePaths.length === 0) return;
    const first = settings.folders.length === 0;
    const all = [...new Set([...settings.folders, ...filePaths.map((path) => resolve(path))])];
    // A folder inside another on the list is backed up with it already.
    settings.folders = all.filter((path) => !all.some((other) => other !== path && path.startsWith(other.endsWith(sep) ? other : other + sep)));
    saveSettings(settings);
    if (first) setStartup(true);
    await applyBackup();
    refreshTray();
  });
  local('app:remove-folder', async (path: string) => {
    settings.folders = settings.folders.filter((folder) => folder !== path);
    saveSettings(settings);
    await applyBackup();
    refreshTray();
  });
  local('app:set-paused', (paused: boolean) => setPaused(paused === true));
  local('app:set-startup', (on: boolean) => setStartup(on === true));
  local('app:look-now', () => backup.look());
  local('app:open-platen', openMain);
  local('app:update', () => updates.install());

  web('web:needs-session', (userId: string) => (session && settings.userId === userId ? null : hostname().slice(0, 100)));
  web('web:give-session', async (userId: string, tokens: Tokens) => {
    if (typeof userId !== 'string' || typeof tokens?.accessToken !== 'string' || typeof tokens.refreshToken !== 'string') return;
    // Someone else signed in here: they have none of what was sent for the last person.
    if (settings.userId !== userId) {
      if (session) await dropSession();
      await ledger.clear();
    }
    useSession(toSession(tokens));
    settings.userId = userId;
    saveSettings(settings);
    await applyBackup();
    refreshTray();
  });
  web('web:signed-out', () => dropSession().then(refreshTray));
  web('web:open-backup', openBackupWindow);
}

/** Lets the server know, and keeps what is done; but never holds up a shutdown. */
async function windDown(): Promise<void> {
  await Promise.race([
    backup.configure({ folders: [], client: null, paused: true }).then(() => ledger.save()),
    new Promise((done) => setTimeout(done, 3_000)),
  ]).catch(() => {});
  woundDown = true;
}

function setUpUpdates(): void {
  updates = startUpdates({
    isIdle: () =>
      BrowserWindow.getAllWindows().length === 0 && !['looking', 'uploading', 'waiting'].includes(backup.status.state),
    triedBefore: (version) => settings.updateTried === version,
    onReady: () => {
      refreshTray();
      changed();
    },
    prepare: async (version, byItself) => {
      if (byItself) settings.updateTried = version;
      else settings.reopen = true;
      saveSettings(settings);
      quitting = true;
      await windDown();
    },
    onFailed: () => {
      quitting = false;
      woundDown = false;
      settings.reopen = false;
      saveSettings(settings);
      void applyBackup();
    },
  });
}

// --- life -----------------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId('com.platen.desktop');
  app.on('second-instance', openMain);
  app.on('activate', openMain);

  // Closing the window leaves the backup running; without one there is no reason to stay.
  app.on('window-all-closed', () => {
    if (quitting) return;
    if (settings.folders.length === 0) return app.quit();
    if (!settings.toldAboutTray) {
      settings.toldAboutTray = true;
      saveSettings(settings);
      notify('Platen is still backing up', 'It keeps running by the clock. Quit it from there.');
    }
  });

  app.on('before-quit', (event) => {
    quitting = true;
    if (woundDown || !backup) return;
    event.preventDefault();
    void windDown().then(() => app.quit());
  });

  void app.whenReady().then(async () => {
    settings = loadSettings();
    session = openSession(settings.session);
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: 'Platen',
          submenu: [
            { label: 'Folder backup…', click: openBackupWindow },
            { label: 'Change server…', click: () => { openMain(); void mainWindow?.loadFile(join(UI, 'connect.html')); } },
            { type: 'separator' },
            { label: 'Quit', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() },
          ],
        },
        { role: 'editMenu' },
        {
          label: 'View',
          submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }],
        },
      ]),
    );

    const web = electronSession.defaultSession;
    web.setUserAgent(`${web.getUserAgent()} PlatenDesktop`);
    const allowed = new Set(['fullscreen', 'screen-wake-lock', 'clipboard-sanitized-write']);
    web.setPermissionRequestHandler((_contents, permission, answer) => answer(allowed.has(permission)));
    web.setPermissionCheckHandler((_contents, permission) => allowed.has(permission));

    ledger = new Ledger(join(app.getPath('userData'), 'backed-up.json'));
    await ledger.load();
    backup = new Backup({ ledger, deviceId: settings.deviceId, deviceName: hostname(), onStatus });
    setUpUpdates();
    setUpPages();
    refreshTray();
    const quietly = process.argv.includes(HIDDEN) || (process.argv.includes(UPDATED) && !settings.reopen);
    if (settings.reopen) {
      settings.reopen = false;
      saveSettings(settings);
    }
    if (!quietly) openMain();
    await applyBackup();
    // The folders may have changed while it slept, and the network was away.
    powerMonitor.on('resume', () => backup.look());
  });
}
