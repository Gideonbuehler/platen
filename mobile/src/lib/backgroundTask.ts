import * as BackgroundFetch from 'expo-background-fetch';
import * as TaskManager from 'expo-task-manager';
import { getSettings, recordRun, runBackup } from './backup';
import { syncPhoneAlbums } from './albumMirror';
import { checkSharedActivity } from './notifications';
import { runAutoSave } from './sharedSave';
import { refreshWidgets } from '../widgets/update';

export const BACKUP_TASK = 'platen-backup';

/*
 * Despite the name, the task also keeps shared albums current (notifications
 * for phones without pushes, photos saved by themselves) and the phone's
 * albums mirrored, so it stays registered while signed in, backup on or off.
 *
 * WHERE THIS FILE IS IMPORTED MATTERS. The task has to be defined while the
 * JS bundle loads, which is why index.ts imports it. When Android (or iOS)
 * wakes a closed app for the task, it runs the bundle without rendering a
 * screen, so app/_layout.tsx never loads. Defined only there (as it once was),
 * the task was missing on every background wake-up, and expo-task-manager
 * answers a task it cannot find by unregistering it: backup never ran in the
 * background, only when the app was opened.
 */

/**
 * Background camera-roll backup.
 *
 * What each platform actually gives us, so expectations stay honest:
 *
 *  - Android: an inexact repeating alarm (expo-background-fetch uses
 *    AlarmManager, not WorkManager) roughly every 15 minutes, delayed by Doze
 *    to its maintenance windows, and blocked entirely when the phone puts the
 *    app to sleep (Samsung's "Sleeping apps", battery "Restricted"). The
 *    Backup screen says when the task last ran, so a blocked one shows.
 *  - iOS: opportunistic only. The system decides when — and it learns from how
 *    the person uses the app, so an app opened daily gets frequent windows and
 *    one opened monthly gets almost none. There is no API that guarantees a
 *    background window, so the app also runs a full sync whenever it is opened.
 *
 * Each background window uploads at most a handful of items. iOS grants roughly
 * 30 seconds before killing the process, and a killed run mid-upload wastes the
 * whole window; small batches always make forward progress because the ledger
 * is written after every file.
 */
const BACKGROUND_BATCH_SIZE = 12;

TaskManager.defineTask(BACKUP_TASK, async () => {
  let newData = false;
  let failed = false;

  // Backup first: it is what the task is for, and on iOS the window is short.
  // Each step on its own, so one that fails (an unreachable server, a shared
  // album gone) never stops the others.
  try {
    const settings = await getSettings();
    if (settings.enabled) {
      const result = await runBackup({ maxItems: BACKGROUND_BATCH_SIZE, trigger: 'background' });
      if (result.uploaded > 0) newData = true;
    } else {
      await recordRun({ trigger: 'background', outcome: 'skipped', reason: 'backup is off' });
    }
  } catch (err) {
    failed = true;
    await recordRun({
      trigger: 'background',
      outcome: 'failed',
      reason: err instanceof Error ? err.message : 'unknown error',
    });
  }

  // The phone's albums, as Platen albums, with what is now backed up.
  try {
    if ((await syncPhoneAlbums({ minIntervalMs: 30 * 60 * 1000 })) > 0) newData = true;
  } catch {
    // Next time.
  }

  // Shared albums: news to show, and photos to save from the albums that
  // save by themselves.
  try {
    await checkSharedActivity();
    if ((await runAutoSave()) > 0) newData = true;
  } catch {
    // Next time.
  }

  // On Android this is also what rotates the widget photo through the day.
  try {
    await refreshWidgets();
  } catch {
    // Next time.
  }

  if (newData) return BackgroundFetch.BackgroundFetchResult.NewData;
  // Reporting failure tells iOS to back off, which is the right response to
  // a server that is unreachable — it stops us burning battery retrying.
  return failed ? BackgroundFetch.BackgroundFetchResult.Failed : BackgroundFetch.BackgroundFetchResult.NoData;
});

/**
 * Schedules the task, if it is not already. Called every time the app starts
 * while signed in, so a task that was dropped (an app update, a force stop,
 * or older builds unregistering it) comes back the next time Platen opens.
 */
export async function registerBackgroundBackup(): Promise<void> {
  const already = await TaskManager.isTaskRegisteredAsync(BACKUP_TASK);
  if (already) return;

  await BackgroundFetch.registerTaskAsync(BACKUP_TASK, {
    // A floor, not a promise: both platforms treat it as "no more often than".
    minimumInterval: 15 * 60,
    stopOnTerminate: false, // Android: survive the app being swiped away
    startOnBoot: true,      // Android: resume after a reboot
  });
}

export async function unregisterBackgroundBackup(): Promise<void> {
  if (await TaskManager.isTaskRegisteredAsync(BACKUP_TASK)) {
    await BackgroundFetch.unregisterTaskAsync(BACKUP_TASK);
  }
}

/** Whether the task is scheduled with the system right now. */
export async function isBackgroundBackupRegistered(): Promise<boolean> {
  try {
    return await TaskManager.isTaskRegisteredAsync(BACKUP_TASK);
  } catch {
    return false;
  }
}

/** Whether the OS is currently willing to run background work at all — the
 *  user may have disabled Background App Refresh system-wide. */
export async function getBackgroundStatus(): Promise<{
  available: boolean;
  reason: string;
}> {
  const status = await BackgroundFetch.getStatusAsync();

  switch (status) {
    case BackgroundFetch.BackgroundFetchStatus.Restricted:
      return {
        available: false,
        reason: 'Background activity is restricted on this device (parental controls or low power mode).',
      };
    case BackgroundFetch.BackgroundFetchStatus.Denied:
      return {
        available: false,
        reason: 'Background App Refresh is turned off. Enable it in system settings for automatic backup.',
      };
    default:
      return { available: true, reason: '' };
  }
}
