import AsyncStorage from '@react-native-async-storage/async-storage';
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
const ROTATION_PREFIX = 'platen.widget.rotation.';

/** A rotation is refreshed by the app; the widget moves to its next photo this often on its own. */
export const ROTATE_EVERY_MS = 30 * 60 * 1000;
/** Photos in a rotation. */
export const ROTATION_SIZE = 6;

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
  if (gone && gone.kind !== 'memories' && !Object.values(sources).some((s) => sourceKey(s) === sourceKey(gone))) {
    await AsyncStorage.removeItem(ROTATION_PREFIX + sourceKey(gone)).catch(() => {});
  }
}

export interface Rotation {
  photos: WidgetPhoto[];
  /** The few-hour slot it was picked for; a new slot picks afresh. */
  slot: number;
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
): WidgetPhoto | null {
  const source = sources[String(widgetId)];
  if (!source || source.kind === 'memories') return snapshot.photo;
  const rotation = rotations.get(sourceKey(source));
  if (!rotation || rotation.photos.length === 0) return snapshot.photo;
  return rotation.photos[rotationIndex(rotation.photos.length, now, ROTATE_EVERY_MS)] ?? snapshot.photo;
}

/** Every rotation the widgets use, read once for drawing them. */
export async function readRotations(sources: Record<string, WidgetSource>): Promise<Map<string, Rotation | null>> {
  const keys = new Set(Object.values(sources).filter((s) => s.kind !== 'memories').map(sourceKey));
  const entries = await Promise.all([...keys].map(async (key) => [key, await readRotation(key)] as const));
  return new Map(entries);
}
