import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import * as Battery from 'expo-battery';
import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import { Platform } from 'react-native';
import { api, getAccessToken, getServerUrl } from './api';
import { uploadBlock, type DeviceState } from './conditions';
import {
  appendRun,
  describeRun,
  outcomeOf,
  parseLog,
  type RunLogEntry,
  type RunTrigger,
  type SeenDevice,
} from './backupLog';
import { guessMimeType } from './mime';
import { isPluggedIn } from './nativeMedia';
import type { DeviceAssetsResponse } from '../types';
import { phoneCaptureTime } from './captureTime';
import { startUploadReport } from './uploadStatus';

/**
 * Automatic camera-roll backup.
 *
 * Dedupe is layered, cheapest first:
 *
 *  1. A local ledger of MediaLibrary asset ids that have already been uploaded.
 *     This is the hot path and makes a re-scan of a 40k-photo roll almost free.
 *  2. The server's `device_asset_id` index, fetched once after a reinstall to
 *     rebuild the ledger without re-sending a single byte.
 *  3. The server's sha256 uniqueness constraint, which is authoritative. Even
 *     if both caches are wrong, the same photo can never be stored twice.
 *
 * Hashing files on the phone was deliberately rejected: reading a 4 GB video
 * into JS to digest it is far more expensive than letting the server hash the
 * bytes it is already receiving.
 */

const KEYS = {
  enabled: 'platen.backup.enabled',
  wifiOnly: 'platen.backup.wifiOnly',
  chargingOnly: 'platen.backup.chargingOnly',
  includeVideos: 'platen.backup.includeVideos',
  ledger: 'platen.backup.ledger',
  /** Phone media id → the server asset it became, for the gallery. */
  links: 'platen.backup.links',
  /** Phone media ids whose Platen copy is behind a password, for the gallery to leave out. */
  locked: 'platen.backup.locked',
  deviceId: 'platen.backup.deviceId',
  lastRun: 'platen.backup.lastRun',
  stats: 'platen.backup.stats',
  /** Recent runs and why each skipped or stopped (backupLog.ts). */
  log: 'platen.backup.log',
  /** The background task's last run, kept apart: app opens can push it out of the log. */
  lastBackground: 'platen.backup.lastBackground',
} as const;

export interface BackupSettings {
  enabled: boolean;
  wifiOnly: boolean;
  /** Only upload while plugged in, so a big backlog never drains the battery. */
  chargingOnly: boolean;
  includeVideos: boolean;
}

export interface BackupStats {
  uploaded: number;
  skipped: number;
  failed: number;
  lastRun: string | null;
  /** Assets on the device that are not yet on the server. */
  pending: number;
  total: number;
}

export interface BackupProgress {
  current: number;
  total: number;
  filename: string;
  /** The photo being sent, for showing it (file:// on Android, ph:// on iOS). */
  uri?: string;
}

// --- settings ---------------------------------------------------------------

export async function getSettings(): Promise<BackupSettings> {
  const [enabled, wifiOnly, chargingOnly, includeVideos] = await Promise.all([
    AsyncStorage.getItem(KEYS.enabled),
    AsyncStorage.getItem(KEYS.wifiOnly),
    AsyncStorage.getItem(KEYS.chargingOnly),
    AsyncStorage.getItem(KEYS.includeVideos),
  ]);
  return {
    enabled: enabled === 'true',
    // Default on: nobody wants to discover their holiday videos ate a data plan.
    wifiOnly: wifiOnly === null ? true : wifiOnly === 'true',
    chargingOnly: chargingOnly === 'true',
    includeVideos: includeVideos === null ? true : includeVideos === 'true',
  };
}

export async function setSettings(patch: Partial<BackupSettings>): Promise<void> {
  const entries: [string, string][] = [];
  if (patch.enabled !== undefined) entries.push([KEYS.enabled, String(patch.enabled)]);
  if (patch.wifiOnly !== undefined) entries.push([KEYS.wifiOnly, String(patch.wifiOnly)]);
  if (patch.chargingOnly !== undefined) {
    entries.push([KEYS.chargingOnly, String(patch.chargingOnly)]);
  }
  if (patch.includeVideos !== undefined) {
    entries.push([KEYS.includeVideos, String(patch.includeVideos)]);
  }
  if (entries.length > 0) await AsyncStorage.multiSet(entries);
}

// --- device conditions ----------------------------------------------------------

async function readDeviceState(): Promise<DeviceState & { pluggedFrom: SeenDevice['pluggedFrom'] }> {
  const [network, battery] = await Promise.all([
    NetInfo.fetch(),
    Battery.getBatteryStateAsync().catch(() => Battery.BatteryState.UNKNOWN),
  ]);
  const details = network.details as { isConnectionExpensive?: boolean } | null;
  // Whether a charger is connected, asked of Android directly: the battery
  // state below reads "unplugged" on a phone that is plugged in but holding
  // its battery at 85% (Samsung's "Protect battery"), which kept backups
  // waiting for a plug that was already in. The battery state is the
  // fallback for builds without the check; FULL still means plugged in, and
  // UNKNOWN (simulators, some tablets) counts as unplugged: the person
  // asked not to run on battery.
  const plugged = isPluggedIn();
  return {
    networkType: network.isConnected === false ? 'none' : network.type,
    metered: typeof details?.isConnectionExpensive === 'boolean' ? details.isConnectionExpensive : null,
    charging:
      plugged ?? (battery === Battery.BatteryState.CHARGING || battery === Battery.BatteryState.FULL),
    pluggedFrom: plugged === null ? 'battery' : 'android',
  };
}

const seen = (device: Awaited<ReturnType<typeof readDeviceState>>): SeenDevice => ({
  network: device.networkType,
  metered: device.metered,
  plugged: device.charging,
  pluggedFrom: device.pluggedFrom,
});

/** Short words for the log, by why uploading waits. */
const BLOCK_WORDS = {
  'not-plugged-in': 'not plugged in',
  'no-network': 'no network',
  'not-wifi': 'not on Wi-Fi',
} as const;

interface Blocked {
  message: string;
  /** For the log. */
  words: string;
  device: SeenDevice;
}

async function checkBlocked(rules: BackupSettings): Promise<Blocked | null> {
  if (!rules.wifiOnly && !rules.chargingOnly) return null;
  const device = await readDeviceState();
  const block = uploadBlock(rules, device);
  return block ? { message: block.message, words: BLOCK_WORDS[block.code], device: seen(device) } : null;
}

/** Why a backup would wait right now under these settings, or null if it would run. */
export async function getBlockedReason(settings?: BackupSettings): Promise<string | null> {
  return (await checkBlocked(settings ?? (await getSettings())))?.message ?? null;
}

/** The phone's network and power as a backup sees them, for the Backup screen. */
export async function getSeenDevice(): Promise<SeenDevice> {
  return seen(await readDeviceState());
}

// --- run log ----------------------------------------------------------------

/** Recent runs, newest first. */
export async function getRunLog(): Promise<RunLogEntry[]> {
  return parseLog(await AsyncStorage.getItem(KEYS.log).catch(() => null));
}

/** The background task's last run, or null if it has never run (or never got this far). */
export async function getLastBackgroundRun(): Promise<RunLogEntry | null> {
  const raw = await AsyncStorage.getItem(KEYS.lastBackground).catch(() => null);
  return parseLog(raw ? `[${raw}]` : null)[0] ?? null;
}

/**
 * Notes a run in the log, and in the device log too (`adb logcat -s
 * ReactNativeJS` on Android, Console.app on iOS), so a phone that never
 * seems to back up shows why. Never throws: the log is a nicety.
 */
export async function recordRun(entry: Omit<RunLogEntry, 'at'>): Promise<void> {
  const full: RunLogEntry = { at: new Date().toISOString(), ...entry };
  console.log(`[platen backup] ${full.trigger}: ${describeRun(full)}`);
  try {
    await AsyncStorage.setItem(KEYS.log, JSON.stringify(appendRun(await getRunLog(), full)));
    if (full.trigger === 'background') await AsyncStorage.setItem(KEYS.lastBackground, JSON.stringify(full));
  } catch {
    // Storage full: the screen just has less history.
  }
}

// --- device identity --------------------------------------------------------

/** A stable id for this install, so the server can group this phone's uploads. */
export async function getDeviceId(): Promise<string> {
  let id = await AsyncStorage.getItem(KEYS.deviceId);
  if (!id) {
    id = `${Platform.OS}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    await AsyncStorage.setItem(KEYS.deviceId, id);
  }
  return id;
}

const reportRun = (deviceId: string, total: number) =>
  startUploadReport((report) => api.reportUpload(deviceId, report), {
    deviceName: Platform.OS === 'ios' ? 'iPhone' : 'Android phone',
    total,
    album: null,
  });

// --- ledger -----------------------------------------------------------------

async function readLedger(): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.ledger);
    return raw ? new Set(JSON.parse(raw) as string[]) : new Set();
  } catch {
    return new Set();
  }
}

async function writeLedger(ledger: Set<string>): Promise<void> {
  await AsyncStorage.setItem(KEYS.ledger, JSON.stringify([...ledger]));
}

async function readLinks(): Promise<Record<string, string>> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.links);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

async function writeLinks(links: Record<string, string>): Promise<void> {
  await AsyncStorage.setItem(KEYS.links, JSON.stringify(links));
}

/** Records a photo the app uploaded itself (an edited copy), so backup does not send it again. */
export async function rememberUpload(phoneId: string, assetId: string): Promise<void> {
  await rememberUploads({ [phoneId]: assetId });
}

/**
 * Photos saved to the phone from a shared album: already in Platen (as
 * someone's photo), so backup leaves them be, and the gallery knows which
 * server photo each one is.
 */
export async function rememberSavedCopies(saved: Record<string, string>): Promise<void> {
  if (Object.keys(saved).length > 0) await rememberUploads(saved);
}

/** The same for several at once: one read and one write of the ledger. */
async function rememberUploads(uploaded: Record<string, string>): Promise<void> {
  const [ledger, links] = await Promise.all([readLedger(), readLinks()]);
  for (const [phoneId, assetId] of Object.entries(uploaded)) {
    ledger.add(phoneId);
    links[phoneId] = assetId;
  }
  await Promise.all([writeLedger(ledger), writeLinks(links)]);
}

/**
 * Backs these phone photos up now, outside a backup run, whatever the backup
 * settings say: favouriting a photo, or putting it in an album, needs its copy
 * in Platen, and the person asked for that just now.
 *
 * Resolves phone id → Platen id for each one. Throws if one cannot be sent;
 * the ones before it are still recorded.
 */
export async function backupNow(
  phoneIds: string[],
  onProgress?: (done: number, total: number) => void,
): Promise<Record<string, string>> {
  const [base, token, deviceId] = await Promise.all([getServerUrl(), getAccessToken(), getDeviceId()]);
  if (!base || !token) throw new Error('Connect to your server to back these up first.');

  const uploaded: Record<string, string> = {};
  const report = reportRun(deviceId, phoneIds.length);
  try {
    for (const [index, phoneId] of phoneIds.entries()) {
      report.update(index, 0, null);
      const asset = await MediaLibrary.getAssetInfoAsync(phoneId);
      const outcome = await uploadAsset(asset, base, token, deviceId);
      if (!outcome.ok || !outcome.assetId) {
        throw new Error(outcome.error ?? 'The server did not take the photo.');
      }
      uploaded[phoneId] = outcome.assetId;
      onProgress?.(index + 1, phoneIds.length);
    }
  } finally {
    report.update(Object.keys(uploaded).length, 0, null);
    report.finish();
    if (Object.keys(uploaded).length > 0) await rememberUploads(uploaded);
  }
  return uploaded;
}

/**
 * What the gallery needs to know about the phone's photos: which ones a
 * backup has sent, and which server photo each became (where known).
 */
export async function getGalleryLinks(): Promise<GalleryLinks> {
  const [links, backedUp, locked] = await Promise.all([readLinks(), readLedger(), readLocked()]);
  return { links, backedUp, locked };
}

export interface GalleryLinks {
  links: Record<string, string>;
  backedUp: Set<string>;
  /** In a locked album or the secure folder: not to be shown outside it. */
  locked: Set<string>;
}

async function readLocked(): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.locked);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

/** These Platen photos have just been locked: the phone's own copies go out of sight with them. */
export async function noteLocked(assetIds: string[]): Promise<void> {
  const [links, locked] = await Promise.all([readLinks(), readLocked()]);
  const ids = new Set(assetIds);
  for (const [phoneId, assetId] of Object.entries(links)) if (ids.has(assetId)) locked.add(phoneId);
  await AsyncStorage.setItem(KEYS.locked, JSON.stringify([...locked]));
}

/**
 * Rebuilds the ledger from the server after a reinstall, so a fresh install
 * does not re-upload a library the server already has. Also learns which
 * server photo each upload became, which the gallery uses to show the phone's
 * own file in place of the server's.
 */
export async function syncLedgerFromServer(): Promise<number> {
  const response = await fetchDeviceAssets();
  if (!response) return 0;
  const { deviceAssetIds, assets = [] } = response;
  const [ledger, links] = await Promise.all([readLedger(), readLinks()]);
  for (const id of deviceAssetIds) ledger.add(id);
  for (const { deviceAssetId, assetId } of assets) links[deviceAssetId] = assetId;
  const locked = assets.filter((asset) => asset.locked).map((asset) => asset.deviceAssetId);
  await Promise.all([
    writeLedger(ledger),
    writeLinks(links),
    AsyncStorage.setItem(KEYS.locked, JSON.stringify(locked)),
  ]);
  return deviceAssetIds.length;
}

/** What the server has from this phone, by media library id. Null when it cannot be reached. */
export async function fetchDeviceAssets(): Promise<DeviceAssetsResponse | null> {
  const [base, token, deviceId] = await Promise.all([
    getServerUrl(),
    getAccessToken(),
    getDeviceId(),
  ]);
  if (!base || !token) return null;

  try {
    const response = await fetch(
      `${base}/api/assets/device/${encodeURIComponent(deviceId)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!response.ok) return null;
    return (await response.json()) as DeviceAssetsResponse;
  } catch {
    return null;
  }
}

// --- permissions ------------------------------------------------------------

export async function ensurePermission(): Promise<boolean> {
  const current = await MediaLibrary.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;
  const requested = await MediaLibrary.requestPermissionsAsync();
  return requested.granted;
}

// --- scanning ---------------------------------------------------------------

/** Every asset on the device, oldest first so a backup fills in chronologically. */
async function listDeviceAssets(includeVideos: boolean): Promise<MediaLibrary.Asset[]> {
  const mediaType: MediaLibrary.MediaTypeValue[] = includeVideos
    ? [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video]
    : [MediaLibrary.MediaType.photo];

  const all: MediaLibrary.Asset[] = [];
  let after: string | undefined;
  let hasNextPage = true;

  while (hasNextPage) {
    const page = await MediaLibrary.getAssetsAsync({
      mediaType,
      first: 200,
      after,
      sortBy: [[MediaLibrary.SortBy.creationTime, false]],
    });
    all.push(...page.assets);
    after = page.endCursor;
    hasNextPage = page.hasNextPage;
  }

  return all;
}

export async function getStats(): Promise<BackupStats> {
  const [settings, ledger, lastRun, statsRaw] = await Promise.all([
    getSettings(),
    readLedger(),
    AsyncStorage.getItem(KEYS.lastRun),
    AsyncStorage.getItem(KEYS.stats),
  ]);

  const stored = statsRaw
    ? (JSON.parse(statsRaw) as { uploaded: number; skipped: number; failed: number })
    : { uploaded: 0, skipped: 0, failed: 0 };

  let total = 0;
  let pending = 0;

  if (await MediaLibrary.getPermissionsAsync().then((p) => p.granted)) {
    const assets = await listDeviceAssets(settings.includeVideos);
    total = assets.length;
    pending = assets.filter((asset) => !ledger.has(asset.id)).length;
  }

  return { ...stored, lastRun, pending, total };
}

// --- upload -----------------------------------------------------------------

interface UploadOutcome {
  ok: boolean;
  duplicate: boolean;
  /** The server photo it became, or already was. */
  assetId?: string;
  error?: string;
}

async function uploadAsset(
  asset: MediaLibrary.Asset,
  base: string,
  token: string,
  deviceId: string,
): Promise<UploadOutcome> {
  // On iOS the `uri` is a ph:// reference that cannot be read directly; only
  // getAssetInfoAsync resolves it to a real file. On Android it is already a
  // file:// path, but going through the same call keeps one code path.
  const info = await MediaLibrary.getAssetInfoAsync(asset, { shouldDownloadFromNetwork: true });
  const localUri = info.localUri ?? asset.uri;

  if (!localUri) {
    // Typically an iCloud asset that has not been downloaded and could not be
    // fetched — worth retrying on a later run rather than marking as done.
    return { ok: false, duplicate: false, error: 'File not available on this device' };
  }

  // `asset.filename` is the name the camera gave the file ("IMG_1234.HEIC");
  // the local URI can be a temp copy, so prefer the former and fall back.
  const isVideo = asset.mediaType === MediaLibrary.MediaType.video;
  const mimeType = guessMimeType(asset.filename || localUri, isVideo);

  const takenAt = phoneCaptureTime(asset.creationTime, asset.modificationTime);

  try {
    const result = await FileSystem.uploadAsync(`${base}/api/assets/upload`, localUri, {
      httpMethod: 'POST',
      uploadType: FileSystem.FileSystemUploadType.MULTIPART,
      fieldName: 'file',
      mimeType,
      parameters: {
        // Left out when the phone has no real date for the file: the server
        // reads one from the photo itself or its filename, rather than 1970.
        ...(takenAt !== null ? { takenAt: new Date(takenAt).toISOString() } : {}),
        deviceId,
        deviceAssetId: asset.id,
      },
      headers: { Authorization: `Bearer ${token}` },
    });

    if (result.status >= 200 && result.status < 300) {
      const body = JSON.parse(result.body) as { duplicate?: boolean; asset?: { id?: string } };
      return { ok: true, duplicate: body.duplicate === true, assetId: body.asset?.id };
    }

    let message = `Server returned ${result.status}`;
    try {
      message = (JSON.parse(result.body) as { message?: string }).message ?? message;
    } catch {
      /* non-JSON error body */
    }
    return { ok: false, duplicate: false, error: message };
  } catch (err) {
    return {
      ok: false,
      duplicate: false,
      error: err instanceof Error ? err.message : 'Upload failed',
    };
  }
}

export interface RunOptions {
  /** What started it, for the run log. Background runs never ask for photo access. */
  trigger?: RunTrigger;
  onProgress?: (progress: BackupProgress) => void;
  /** Caps a background run so the OS does not kill us mid-upload. */
  maxItems?: number;
  signal?: { cancelled: boolean };
  /** Upload even off Wi-Fi or on battery: the person tapped "Back up anyway". */
  ignoreConditions?: boolean;
}

export interface RunResult {
  uploaded: number;
  skipped: number;
  failed: number;
  remaining: number;
  /** Set when the run stopped, or never started, for Wi-Fi or charging. */
  blocked?: string;
  /** Short words for why it did nothing or stopped: "not plugged in", "not signed in". */
  reason?: string;
}

/**
 * Uploads everything on the device that is not already on the server.
 *
 * Safe to call repeatedly and safe to interrupt: the ledger is written after
 * each success, so a run that is killed halfway resumes exactly where it left
 * off rather than starting over.
 */
export async function runBackup(options: RunOptions = {}): Promise<RunResult> {
  const { onProgress, maxItems, signal, ignoreConditions, trigger = 'manual' } = options;
  const nothing = { uploaded: 0, skipped: 0, failed: 0, remaining: 0 };

  const [settings, base, token, deviceId] = await Promise.all([
    getSettings(),
    getServerUrl(),
    getAccessToken(),
    getDeviceId(),
  ]);

  if (!base || !token) {
    await recordRun({ trigger, outcome: 'skipped', reason: 'not signed in' });
    return { ...nothing, reason: 'not signed in' };
  }
  // In the background there is nobody to ask: a request would fail or hang.
  const allowed =
    trigger === 'background'
      ? await MediaLibrary.getPermissionsAsync().then((p) => p.granted)
      : await ensurePermission();
  if (!allowed) {
    await recordRun({ trigger, outcome: 'skipped', reason: 'no access to photos' });
    return { ...nothing, reason: 'no access to photos' };
  }

  // Checked before listing the roll, which is itself real work on a big one.
  const checkConditions = () => (ignoreConditions ? null : checkBlocked(settings));
  const blockedAtStart = await checkConditions();
  if (blockedAtStart) {
    await recordRun({ trigger, outcome: 'skipped', reason: blockedAtStart.words, device: blockedAtStart.device });
    return { ...nothing, blocked: blockedAtStart.message, reason: blockedAtStart.words };
  }

  const [ledger, links] = await Promise.all([readLedger(), readLinks()]);
  const assets = await listDeviceAssets(settings.includeVideos);
  const queue = assets.filter((asset) => !ledger.has(asset.id));

  const batch = maxItems ? queue.slice(0, maxItems) : queue;

  let uploaded = 0;
  let skipped = 0;
  let failed = 0;
  let blocked: Blocked | undefined;
  let attempted = 0;
  let lastError: string | undefined;

  const report = reportRun(deviceId, batch.length);
  try {
    for (let i = 0; i < batch.length; i++) {
      if (signal?.cancelled) break;

      // Unplugging or walking out of Wi-Fi range mid-run stops at the next file
      // rather than finishing a backlog that could be thousands long.
      if (i > 0) {
        const reason = await checkConditions();
        if (reason) {
          blocked = reason;
          break;
        }
      }
      attempted++;

      const asset = batch[i]!;
      onProgress?.({ current: i + 1, total: batch.length, filename: asset.filename, uri: asset.uri });

      report.update(uploaded + skipped, failed, asset.filename);

      // Asked for each time: a token lasts an hour, and a first backup far longer.
      const outcome = await uploadAsset(asset, base, (await getAccessToken()) ?? token, deviceId);

      if (outcome.ok) {
        // "Already on the server" counts as backed up — that is the whole point
        // of the checksum constraint, and re-offering it every run is pointless.
        if (outcome.duplicate) skipped++;
        else uploaded++;

        ledger.add(asset.id);
        if (outcome.assetId) links[asset.id] = outcome.assetId;
        // Persist as we go. Batching this would mean a killed background task
        // loses its record of work that genuinely completed.
        await Promise.all([writeLedger(ledger), writeLinks(links)]);
      } else {
        failed++;
        lastError = outcome.error;
      }
    }
  } finally {
    if (attempted > 0) report.update(uploaded + skipped, failed, null);
    report.finish();
  }

  await AsyncStorage.multiSet([
    [KEYS.lastRun, new Date().toISOString()],
    [KEYS.stats, JSON.stringify({ uploaded, skipped, failed })],
  ]);

  const result: RunResult = {
    uploaded,
    skipped,
    failed,
    remaining: queue.length - attempted,
    ...(blocked ? { blocked: blocked.message, reason: blocked.words } : {}),
  };
  const outcome = outcomeOf(result);
  await recordRun({
    trigger,
    outcome,
    ...(blocked ? { reason: blocked.words, device: blocked.device } : {}),
    ...(outcome === 'failed' && lastError ? { reason: lastError } : {}),
    uploaded,
    duplicates: skipped,
    failed,
    remaining: result.remaining,
  });
  return result;
}

/** Clears the local ledger so the next run re-offers everything. The server
 *  still refuses duplicates, so this costs bandwidth but never data. */
export async function resetLedger(): Promise<void> {
  await AsyncStorage.removeItem(KEYS.ledger);
}
