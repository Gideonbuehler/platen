import { requireOptionalNativeModule } from 'expo';
import * as MediaLibrary from 'expo-media-library';

/**
 * The app's own Android module (modules/platen-media): the phone's trash,
 * sharing several files at once, and photos the camera hands over.
 *
 * Optional on purpose. A build from before it existed, and iOS, simply lack
 * it, and everything here falls back to what the Expo libraries can do.
 */
interface PlatenMediaModule {
  haptic?(kind: HapticKind): boolean;
  canTrash(): boolean;
  trashAsync(ids: string[]): Promise<boolean>;
  canSkipTrashPrompt?(): boolean;
  isPluggedIn?(): boolean | null;
  canFlipWidgetPhotos?(): boolean;
  showPhotoFlipper?(
    widgetId: number,
    photos: { assetId: string; base64: string; title: string; subtitle: string }[],
    intervalMs: number,
    showCaption: boolean,
    widthDp: number,
    heightDp: number,
  ): Promise<void>;
  canAskToSkipTrashPrompt?(): boolean;
  openSkipTrashPromptSettings?(): boolean;
  shareAsync(uris: string[], mimeType: string, title: string): Promise<void>;
  takeLaunchReview(): string | null;
  trimVideoAsync?(input: string, output: string, startMs: number, endMs: number): Promise<void>;
  addListener(event: 'onReview', listener: (event: { uri: string }) => void): { remove(): void };
}

const native = requireOptionalNativeModule<PlatenMediaModule>('PlatenMedia');

/**
 * Whether a charger is connected, from Android itself; null when this build
 * of the app cannot tell (it predates the check) or Android does not say.
 */
export function isPluggedIn(): boolean | null {
  try {
    return native?.isPluggedIn?.() ?? null;
  } catch {
    return null;
  }
}

/**
 * A tap felt through the phone's own touch feedback.
 *
 * - longPress: something was picked up (selecting starts).
 * - tick: a small step (one more photo selected, the grid changing size).
 * - confirm / reject: something finished, or could not.
 * - tap: a light press.
 */
export type HapticKind = 'longPress' | 'tick' | 'confirm' | 'reject' | 'tap';

export function haptic(kind: HapticKind): void {
  try {
    native?.haptic?.(kind);
  } catch {
    // Feedback is a nicety; never let it break what was pressed.
  }
}

/** Whether a phone delete goes to Android's trash (Android 11+), so it can be undone for 30 days. */
export function phoneHasTrash(): boolean {
  try {
    return native?.canTrash() ?? false;
  } catch {
    return false;
  }
}

/**
 * Whether phone deletes go through without Android's own "Allow Platen to
 * move this photo to trash?" dialog: true once the person has allowed Platen
 * "media management" (Android 12+).
 */
export function trashPromptSkipped(): boolean {
  try {
    return native?.canSkipTrashPrompt?.() ?? false;
  } catch {
    return false;
  }
}

/** Whether that dialog can be turned off on this phone and with this build of the app. */
export function canSkipTrashPrompt(): boolean {
  try {
    return phoneHasTrash() && (native?.canAskToSkipTrashPrompt?.() ?? false);
  } catch {
    return false;
  }
}

/** Opens Android's page with Platen's "Allow media management" switch. */
export function openTrashPromptSettings(): boolean {
  try {
    return native?.openSkipTrashPromptSettings?.() ?? false;
  } catch {
    return false;
  }
}

/**
 * Deletes photos from the phone, by media library id: to the trash where the
 * phone has one, for good where it does not. Android asks the person to
 * confirm in its own words. Resolves with the ids that went: none if they
 * said no, and only the earlier batches if they said no part way.
 */
export async function deleteFromPhone(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  if (native && phoneHasTrash()) {
    // One confirmation per batch: a request naming thousands of files at once
    // can be too big for Android to pass between apps.
    for (let start = 0; start < ids.length; start += TRASH_BATCH) {
      if (!(await native.trashAsync(ids.slice(start, start + TRASH_BATCH)))) return ids.slice(0, start);
    }
    return ids;
  }
  return (await MediaLibrary.deleteAssetsAsync(ids)) ? ids : [];
}

const TRASH_BATCH = 1000;

/**
 * Whether this build can draw a photo widget that changes every few seconds
 * (a flipper the home screen runs itself; see showPhotoFlipper).
 */
export function canFlipWidgetPhotos(): boolean {
  try {
    return native?.canFlipWidgetPhotos?.() ?? false;
  } catch {
    return false;
  }
}

/** Draws a photo widget as a flipper over these photos, one every `intervalMs`. */
export async function showPhotoFlipper(
  widgetId: number,
  photos: { assetId: string; base64: string; title: string; subtitle: string }[],
  intervalMs: number,
  showCaption: boolean,
  widthDp: number,
  heightDp: number,
): Promise<void> {
  if (!native?.showPhotoFlipper) throw new Error('Fast-changing widgets need the latest version of the app.');
  await native.showPhotoFlipper(widgetId, photos, intervalMs, showCaption, widthDp, heightDp);
}

/** Whether several files can go to the share sheet at once. */
export function canShareMany(): boolean {
  return native !== null;
}

export async function shareUris(uris: string[], mimeType: string): Promise<void> {
  if (!native) throw new Error('Sharing several at once needs the latest version of the app.');
  await native.shareAsync(uris, mimeType, 'Share');
}

/** Whether this build can trim videos. */
export function canTrimVideo(): boolean {
  return typeof native?.trimVideoAsync === 'function';
}

/**
 * Copies the part of a video between two times (milliseconds) into a new MP4
 * file at `output` (a file:// address), without re-encoding. The cut starts
 * at the keyframe at or before `startMs`.
 */
export async function trimVideo(input: string, output: string, startMs: number, endMs: number): Promise<void> {
  if (!native?.trimVideoAsync) throw new Error('Trimming videos needs the latest version of the app.');
  await native.trimVideoAsync(input, output, startMs, endMs);
}

/** The photo the camera opened the app with, if it did. Only returned once. */
export function takeCameraReview(): string | null {
  try {
    return native?.takeLaunchReview() ?? null;
  } catch {
    return null;
  }
}

/** Photos the camera hands over while the app is already running. */
export function onCameraReview(listener: (uri: string) => void): () => void {
  if (!native) return () => {};
  const subscription = native.addListener('onReview', (event) => listener(event.uri));
  return () => subscription.remove();
}
