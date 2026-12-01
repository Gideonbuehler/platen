import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { Image } from 'expo-image';
import type { Asset } from '../types';
import { currentMediaAuth, refreshMediaAuth } from './mediaAuth';
import { mediaSource } from './mediaSource';
import { planWarming } from './thumbnailPlan';

/**
 * Thumbnails fetched ahead, so the grid draws from the phone's disk however
 * far you scroll or jump, the way a gallery of photos stored on the phone does.
 *
 * Runs while the app is open, on Wi-Fi only, a small batch at a time, newest
 * photos first, up to WARM_LIMIT of them (thumbnailPlan.ts): the image cache
 * on the phone holds a few hundred megabytes and drops the oldest when full,
 * so fetching a whole large library would only push out the photos fetched
 * first. It steps aside while the grid is moving, so it never competes with
 * the tiles on screen.
 */

/** Thumbnails asked for at once. */
const BATCH = 40;
/** A breath between batches, so the server and the connection serve the app first. */
const PAUSE_MS = 400;
/** How long after the grid last moved before fetching picks up again. */
const IDLE_MS = 1500;

let busyUntil = 0;
/** The grid moved: background fetching waits until it has been still a moment. */
export function noteGridBusy(): void {
  busyUntil = Date.now() + IDLE_MS;
}

/** Thumbnails fetched since the app started, by cache key. */
const warmed = new Set<string>();
let run: { cancelled: boolean } | null = null;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function onWifi(): Promise<boolean> {
  try {
    const state = await NetInfo.fetch();
    if (!state.isConnected) return false;
    if (state.type === 'wifi' || state.type === 'ethernet') {
      return !(state.details as { isConnectionExpensive?: boolean } | null)?.isConnectionExpensive;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Starts fetching the thumbnails of `assets` (newest first) in the
 * background, replacing any run already going. Safe to call whenever the
 * list changes: what was fetched already is skipped.
 */
export function warmThumbnails(assets: readonly Asset[]): void {
  if (run) run.cancelled = true;
  const mine = { cancelled: false };
  run = mine;
  const planned = planWarming(assets);
  if (planned.length === 0) return;

  void (async () => {
    let at = 0;
    while (at < planned.length && !mine.cancelled) {
      // Only in the foreground, on Wi-Fi, with the grid still.
      if (AppState.currentState !== 'active' || !(await onWifi())) {
        await sleep(30_000);
        continue;
      }
      const wait = busyUntil - Date.now();
      if (wait > 0) {
        await sleep(wait);
        continue;
      }

      // A token read for each batch: a run can outlast the one it began with.
      await refreshMediaAuth();
      const auth = currentMediaAuth();
      if (!auth?.token) {
        await sleep(30_000);
        continue;
      }

      const batch: string[] = [];
      let headers: Record<string, string> | undefined;
      while (at < planned.length && batch.length < BATCH) {
        const asset = planned[at++]!;
        const source = mediaSource(auth, `/assets/${asset.id}/thumbnail`, asset.updatedAt);
        if (!source?.uri || warmed.has(source.uri)) continue;
        batch.push(source.uri);
        headers = source.headers as Record<string, string> | undefined;
      }
      if (batch.length === 0) continue;
      try {
        // Straight to disk: these are for later, and must not push the photos
        // on screen out of memory.
        await Image.prefetch(batch, { headers, cachePolicy: 'disk' });
      } catch {
        // A thumbnail that fails now is fetched when its tile is drawn.
      }
      batch.forEach((uri) => warmed.add(uri));
      await sleep(PAUSE_MS);
    }
    if (run === mine) run = null;
  })();
}

/** Stops any background fetching, as on signing out. */
export function stopWarmingThumbnails(): void {
  if (run) run.cancelled = true;
  run = null;
}
