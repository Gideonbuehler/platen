import type { Album } from '@platen/shared';

/** Whether an album is shared: with anyone, or with you. */
export function isShared(album: Album, userId: string | undefined): boolean {
  return album.sharedWith.length > 0 || album.ownerId !== userId;
}

/**
 * Inviting people to a shared album from the web: the message to text, the
 * link that sends it, and which phone is looking.
 */

export function inviteMessage(albumName: string, url: string): string {
  return `Join my shared album “${albumName}” on Platen: ${url}`;
}

/** A link that opens the phone's messaging app with this written; iOS and Android spell it differently. */
export function smsHref(message: string, userAgent: string = navigator.userAgent): string {
  return isIOS(userAgent) ? `sms:&body=${encodeURIComponent(message)}` : `sms:?body=${encodeURIComponent(message)}`;
}

export function isIOS(userAgent: string = navigator.userAgent): boolean {
  // iPadOS 13+ says it is a Mac; touch points tell them apart.
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && navigator.maxTouchPoints > 1);
}

export function isAndroid(userAgent: string = navigator.userAgent): boolean {
  return /Android/i.test(userAgent);
}
