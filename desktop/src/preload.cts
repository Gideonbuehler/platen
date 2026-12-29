import { contextBridge, ipcRenderer } from 'electron';

/**
 * Two kinds of page get this: the app's own (from its folder), and Platen's,
 * from the person's server. Each is offered only what it needs, and main.ts
 * checks again who is asking.
 */
if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('app', {
    state: () => ipcRenderer.invoke('app:state'),
    connect: (address: string) => ipcRenderer.invoke('app:connect', address),
    retry: () => ipcRenderer.invoke('app:retry'),
    changeServer: () => ipcRenderer.invoke('app:change-server'),
    addFolder: () => ipcRenderer.invoke('app:add-folder'),
    removeFolder: (path: string) => ipcRenderer.invoke('app:remove-folder', path),
    setPaused: (paused: boolean) => ipcRenderer.invoke('app:set-paused', paused),
    setStartup: (on: boolean) => ipcRenderer.invoke('app:set-startup', on),
    lookNow: () => ipcRenderer.invoke('app:look-now'),
    update: () => ipcRenderer.invoke('app:update'),
    openPlaten: () => ipcRenderer.invoke('app:open-platen'),
    onChange: (listener: () => void) => ipcRenderer.on('app:changed', () => listener()),
  });
} else {
  contextBridge.exposeInMainWorld('platenDesktop', {
    needsSession: (userId: string) => ipcRenderer.invoke('web:needs-session', userId),
    giveSession: (userId: string, tokens: unknown) => ipcRenderer.invoke('web:give-session', userId, tokens),
    signedOut: () => ipcRenderer.invoke('web:signed-out'),
    openBackup: () => ipcRenderer.invoke('web:open-backup'),
  });
}
