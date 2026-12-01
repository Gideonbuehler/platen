import AsyncStorage from '@react-native-async-storage/async-storage';
import { canFlipWidgetPhotos } from '../lib/nativeMedia';
import { FLIP_ROTATION_SIZE, flips, optionsFor, ROTATION_SIZE, type WidgetOptions } from './options';
import { rotationIndex } from './pick';
import type { WidgetPhoto, WidgetSnapshot } from './snapshot';

/**
 * What each photo widget shows, chosen when it is added (or long-pressed and
 * reconfigured): on-this-day-and-favourites, or one person or group, whose
 * photos it rotates through.
 *
 * The rotation's photos are kept under a key of their own per person or
 * group, not in the shared snapshot: a handful of encoded photos each, and
 * Android cannot read one stored value bigger than about 2 MB.
 */
export type WidgetSource =
  | { kind: 'memories' }
  | { kind: 'person'; id: string; name: string }
  | { kind: 'group'; id: string; name: string };

const SOURCES_KEY = 'platen.widget.sources';
const OPTIONS_KEY = 'platen.widget.options';
const ROTATION_PREFIX = 'platen.widget.rotation.';

export async function readWidgetOptions(): Promise<Record<string, Partial<WidgetOptions>>> {
  try {
    const raw = await AsyncStorage.getItem(OPTIONS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, Partial<WidgetOptions>>) : {};
  } catch {
    return {};
  }
}

export async function setWidgetOptions(widgetId: number, options: WidgetOptions): Promise<void> {
  const all = await readWidgetOptions();
  all[String(widgetId)] = options;
  await AsyncStorage.setItem(OPTIONS_KEY, JSON.stringify(all));
}

export const sourceKey = (source: WidgetSource): string =>
  source.kind === 'memories' ? 'memories' : `${source.kind}:${source.id}`;

export async function readWidgetSources(): Promise<Record<string, WidgetSource>> {
  try {
    const raw = await AsyncStorage.getItem(SOURCES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, WidgetSource>) : {};
  } catch {
    return {};
  }
}

export async function setWidgetSource(widgetId: number, source: WidgetSource): Promise<void> {
  const sources = await readWidgetSources();
  sources[String(widgetId)] = source;
  await AsyncStorage.setItem(SOURCES_KEY, JSON.stringify(sources));
}

/** A widget was removed: forget its choice, and its rotation if nothing else uses it. */
export async function forgetWidget(widgetId: number): Promise<void> {
  const sources = await readWidgetSources();
  const gone = sources[String(widgetId)];
  delete sources[String(widgetId)];
  await AsyncStorage.setItem(SOURCES_KEY, JSON.stringify(sources));
  const options = await readWidgetOptions();
  if (String(widgetId) in options) {
    delete options[String(widgetId)];
    await AsyncStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
  }
  if (gone && gone.kind !== 'memories' && !Object.values(sources).some((s) => sourceKey(s) === sourceKey(gone))) {
    await AsyncStorage.removeItem(ROTATION_PREFIX + sourceKey(gone)).catch(() => {});
  }
}

export interface Rotation {
  photos: WidgetPhoto[];
  /** The slot it was picked for; a new slot picks afresh. */
  slot: number;
  /** How long its slots are (rotationSlotMs); older rotations have none and are re-picked once. */
  slotMs?: number;
  /** How many photos were asked for (more for a flipping widget). */
  size?: number;
}

export async function readRotation(key: string): Promise<Rotation | null> {
  try {
    const raw = await AsyncStorage.getItem(ROTATION_PREFIX + key);
    return raw ? (JSON.parse(raw) as Rotation) : null;
  } catch {
    return null;
  }
}

export async function writeRotation(key: string, rotation: Rotation): Promise<void> {
  await AsyncStorage.setItem(ROTATION_PREFIX + key, JSON.stringify(rotation));
}

/** The photo a photo widget shows now: its person's or group's, in turn, else on this day. */
export function photoForWidget(
  widgetId: number,
  snapshot: WidgetSnapshot,
  sources: Record<string, WidgetSource>,
  rotations: Map<string, Rotation | null>,
  now: number,
  options: Record<string, Partial<WidgetOptions>> = {},
): WidgetPhoto | null {
  const source = sources[String(widgetId)];
  if (!source || source.kind === 'memories') return snapshot.photo;
  const rotation = rotations.get(sourceKey(source));
  if (!rotation || rotation.photos.length === 0) return snapshot.photo;
  const every = optionsFor(widgetId, options).rotateEveryMs;
  return rotation.photos[rotationIndex(rotation.photos.length, now, every)] ?? snapshot.photo;
}

/**
 * The longest interval among the widgets showing each person or group: one
 * rotation serves them all, so its photos must last for the slowest.
 */
export function slowestIntervals(
  sources: Record<string, WidgetSource>,
  options: Record<string, Partial<WidgetOptions>>,
): Map<string, { source: Exclude<WidgetSource, { kind: 'memories' }>; everyMs: number; size: number }> {
  const result = new Map<string, { source: Exclude<WidgetSource, { kind: 'memories' }>; everyMs: number; size: number }>();
  for (const [id, source] of Object.entries(sources)) {
    if (source.kind === 'memories') continue;
    const everyMs = optionsFor(Number(id), options).rotateEveryMs;
    // A rotation that some widget flips through every few seconds gets more photos.
    const size = flips(everyMs) ? FLIP_ROTATION_SIZE : ROTATION_SIZE;
    const key = sourceKey(source);
    const have = result.get(key);
    result.set(key, {
      source,
      everyMs: Math.max(everyMs, have?.everyMs ?? 0),
      size: Math.max(size, have?.size ?? 0),
    });
  }
  return result;
}

/** What a flipping photo widget shows: all of its rotation, handed to the home screen at once. */
export interface FlipperPlan {
  photos: { assetId: string; base64: string; title: string; subtitle: string }[];
  everyMs: number;
  showCaption: boolean;
}

/**
 * The flipper to draw for this widget, or null to draw it the ordinary way:
 * when its interval is a fast one, it shows a person or group whose photos
 * are on hand, and this build can draw flippers.
 */
export function flipperFor(
  widgetId: number,
  sources: Record<string, WidgetSource>,
  options: Record<string, Partial<WidgetOptions>>,
  rotations: Map<string, Rotation | null>,
): FlipperPlan | null {
  const { rotateEveryMs, showCaption } = optionsFor(widgetId, options);
  if (!flips(rotateEveryMs) || !canFlipWidgetPhotos()) return null;
  const source = sources[String(widgetId)];
  if (!source || source.kind === 'memories') return null;
  const rotation = rotations.get(sourceKey(source));
  if (!rotation || rotation.photos.length === 0) return null;
  return {
    photos: rotation.photos.map(({ assetId, base64, title, subtitle }) => ({ assetId, base64, title, subtitle })),
    everyMs: rotateEveryMs,
    showCaption,
  };
}

/** Every rotation the widgets use, read once for drawing them. */
export async function readRotations(sources: Record<string, WidgetSource>): Promise<Map<string, Rotation | null>> {
  const keys = new Set(Object.values(sources).filter((s) => s.kind !== 'memories').map(sourceKey));
  const entries = await Promise.all([...keys].map(async (key) => [key, await readRotation(key)] as const));
  return new Map(entries);
}
