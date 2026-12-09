/**
 * A short record of recent backup runs, kept so the Backup screen can say what
 * happened and why ("Background · skipped: not plugged in"), and so a phone
 * that never seems to back up shows whether the background task runs at all.
 *
 * Kept free of native modules so it can be unit-tested; backup.ts stores it.
 */

/** What started a run. */
export type RunTrigger = 'background' | 'app-open' | 'plugged-in' | 'manual';

/**
 * - uploaded: sent at least one file.
 * - up-to-date: ran, and there was nothing to send.
 * - skipped: did not start (the reason says why).
 * - stopped: started, then waited part way (unplugged, left Wi-Fi).
 * - failed: an error, or every file it tried failed.
 */
export type RunOutcome = 'uploaded' | 'up-to-date' | 'skipped' | 'stopped' | 'failed';

/** The phone as the run saw it, for working out why it waited. */
export interface SeenDevice {
  network: string;
  metered: boolean | null;
  plugged: boolean;
  /** Where "plugged" came from: Android's own plug check, or the battery state (iOS, older builds). */
  pluggedFrom: 'android' | 'battery';
}

export interface RunLogEntry {
  /** ISO time the run ended. */
  at: string;
  trigger: RunTrigger;
  outcome: RunOutcome;
  /** Short words for why it skipped, stopped or failed: "not plugged in", "backup is off". */
  reason?: string;
  uploaded?: number;
  /** Already on the server. */
  duplicates?: number;
  failed?: number;
  /** Still to upload after this run. */
  remaining?: number;
  device?: SeenDevice;
}

export const MAX_LOG_ENTRIES = 30;

/** The log with `entry` added, newest first, no longer than `max`. */
export function appendRun(log: RunLogEntry[], entry: RunLogEntry, max = MAX_LOG_ENTRIES): RunLogEntry[] {
  return [entry, ...log].slice(0, Math.max(1, max));
}

/** A stored log, tolerating anything unreadable (an older or damaged value) as empty. */
export function parseLog(raw: string | null): RunLogEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is RunLogEntry =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as RunLogEntry).at === 'string' &&
        typeof (entry as RunLogEntry).trigger === 'string' &&
        typeof (entry as RunLogEntry).outcome === 'string',
    );
  } catch {
    return [];
  }
}

const TRIGGERS: Record<RunTrigger, string> = {
  background: 'Background',
  'app-open': 'App opened',
  'plugged-in': 'Plugged in',
  manual: 'Back up now',
};

export function triggerLabel(trigger: RunTrigger): string {
  return TRIGGERS[trigger] ?? trigger;
}

/** One line for a run: "Uploaded 12, 340 to go", "Skipped: not plugged in". */
export function describeRun(entry: RunLogEntry): string {
  const uploaded = entry.uploaded ?? 0;
  const to = entry.remaining ? `, ${entry.remaining.toLocaleString()} to go` : '';
  switch (entry.outcome) {
    case 'uploaded': {
      const failed = entry.failed ? `, ${entry.failed} failed` : '';
      return `Uploaded ${uploaded.toLocaleString()}${failed}${to}`;
    }
    case 'up-to-date':
      return entry.duplicates
        ? `Up to date (${entry.duplicates.toLocaleString()} already on the server)`
        : 'Up to date';
    case 'skipped':
      return `Skipped: ${entry.reason ?? 'unknown reason'}`;
    case 'stopped':
      return `Stopped after ${uploaded.toLocaleString()}: ${entry.reason ?? 'conditions changed'}${to}`;
    case 'failed':
      return `Failed: ${entry.reason ?? 'unknown error'}${to}`;
  }
}

/** What the run saw, for the log: "Wi-Fi, plugged in (Android)". */
export function describeDevice(device: SeenDevice): string {
  const network =
    device.network === 'wifi'
      ? 'Wi-Fi'
      : device.network === 'none'
        ? 'no network'
        : device.metered === false
          ? `${device.network}, unmetered`
          : device.network;
  const power = device.plugged ? 'plugged in' : 'on battery';
  return `${network}, ${power} (${device.pluggedFrom === 'android' ? 'Android plug check' : 'battery state'})`;
}

/** The outcome for a run that went ahead, from its counts. */
export function outcomeOf(result: {
  uploaded: number;
  skipped: number;
  failed: number;
  blocked?: string;
}): RunOutcome {
  if (result.blocked) return result.uploaded + result.skipped > 0 || result.failed > 0 ? 'stopped' : 'skipped';
  if (result.uploaded > 0) return 'uploaded';
  if (result.failed > 0) return 'failed';
  return 'up-to-date';
}
