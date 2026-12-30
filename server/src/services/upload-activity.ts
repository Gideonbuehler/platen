/**
 * What each of a person's devices is uploading, so that every other one can
 * show it.
 *
 * Kept in memory: the devices report every few seconds, so after a restart
 * the picture is complete again before anyone looks, and none of it is worth
 * a database write a second.
 */
import type { UploadActivity, UploadActivityReport } from '@platen/shared';

/** Reports come every few seconds, but a browser lets a tab in the background
 *  run only once a minute. This long without one and the device has gone. */
export const SILENT_AFTER_MS = 90_000;
/** Finished ones stay a while: a tab that was in the background learns from
 *  them that there are new photos. They are only shown for the first minute. */
const FINISHED_FOR_MS = 60 * 60_000;
const STOPPED_FOR_MS = 24 * 60 * 60 * 1000;
/** Nobody has this many; a client that makes up ids must not fill the memory. */
const MAX_DEVICES = 20;

const byUser = new Map<string, Map<string, UploadActivity>>();

export function reportUpload(
  userId: string,
  deviceId: string,
  report: UploadActivityReport,
  now = Date.now(),
): void {
  let devices = byUser.get(userId);
  if (!devices) byUser.set(userId, (devices = new Map()));
  // A report sent just before the final one can arrive after it.
  const before = devices.get(deviceId);
  if (before?.state === 'done' && report.state !== 'done' && before.startedAt === report.startedAt) return;
  // Newest last, so the one dropped is the one not heard from the longest.
  devices.delete(deviceId);
  devices.set(deviceId, { ...report, deviceId, updatedAt: new Date(now).toISOString(), secondsAgo: 0 });
  if (devices.size > MAX_DEVICES) devices.delete(devices.keys().next().value!);
}

export function forgetUpload(userId: string, deviceId: string): void {
  byUser.get(userId)?.delete(deviceId);
}

export function listUploads(userId: string, now = Date.now()): UploadActivity[] {
  const devices = byUser.get(userId);
  if (!devices) return [];
  const shown: UploadActivity[] = [];
  for (const [id, activity] of devices) {
    const quiet = now - Date.parse(activity.updatedAt);
    if (activity.state === 'done' ? quiet > FINISHED_FOR_MS : quiet > STOPPED_FOR_MS) devices.delete(id);
    else {
      const state = activity.state !== 'done' && quiet > SILENT_AFTER_MS ? 'stopped' : activity.state;
      shown.push({ ...activity, state, secondsAgo: Math.round(quiet / 1000) });
    }
  }
  if (devices.size === 0) byUser.delete(userId);
  return shown;
}
