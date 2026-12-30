import { config } from '../config.js';
import { sql } from '../db/index.js';
import { browsersOf, pushToBrowsers } from './webPush.js';

/**
 * Notifications on people's phones about shared albums, through Expo's push
 * service: one HTTPS request reaches both Android (by way of Google) and iOS
 * (by way of Apple). Phones register their Expo push token with the server
 * (POST /api/notifications/token).
 *
 * Best effort and never in the way: a failure to notify never fails what was
 * done, and a phone that has gone (uninstalled, signed out) loses its token on
 * the first refusal. Phones without a push token learn the same news by
 * asking (GET /api/notifications/activity).
 *
 * Browsers that asked for them get the same notices by Web Push (webPush.ts).
 */

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
/** Expo takes at most this many messages per request. */
const CHUNK = 100;

export interface Notice {
  title: string;
  body: string;
  /** Where tapping it leads: the app opens this album, at this photo if given. */
  data: { albumId: string; assetId?: string; kind: string };
}

/** Everyone in an album: its owner and the people it is shared with. */
export async function albumPeople(albumId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    SELECT owner_id AS id FROM albums WHERE id = ${albumId}
    UNION
    SELECT user_id AS id FROM album_users WHERE album_id = ${albumId}
  `;
  return rows.map((row) => row.id);
}

/** Sends a notice to these people's phones and browsers. Resolves once sent, or once it has given up. */
export async function notifyPeople(userIds: string[], notice: Notice): Promise<void> {
  if (!config.PUSH_NOTIFICATIONS || userIds.length === 0) return;
  const tokens = await sql<{ token: string }[]>`
    SELECT token FROM push_tokens WHERE user_id = ANY(${userIds}::uuid[])
  `;
  const browsers = await browsersOf(userIds);
  if (tokens.length === 0 && browsers.length === 0) return;

  // What goes on in a locked album is not for a lock screen, nor for the push
  // services in between.
  const [album] = await sql<{ locked: boolean }[]>`
    SELECT password_hash IS NOT NULL AS locked FROM albums WHERE id = ${notice.data.albumId}
  `;
  if (album?.locked) {
    const { albumId, kind } = notice.data;
    notice = { title: 'Platen', body: 'Something new in a locked album', data: { albumId, kind } };
  }

  await Promise.all([pushToPhones(tokens.map((row) => row.token), notice), pushToBrowsers(browsers, notice)]);
}

async function pushToPhones(tokens: string[], notice: Notice): Promise<void> {
  const messages = tokens.map((token) => ({
    to: token,
    title: notice.title,
    body: notice.body,
    data: notice.data,
    sound: 'default',
    // The app creates this Android channel, so the person can tune or mute
    // shared-album notifications on their own.
    channelId: 'shared-albums',
  }));

  for (let i = 0; i < messages.length; i += CHUNK) {
    const chunk = messages.slice(i, i + CHUNK);
    try {
      const response = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(chunk),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) continue;
      const result = (await response.json()) as {
        data?: { status: string; details?: { error?: string } }[];
      };
      // A phone that has uninstalled the app, or never will receive: forget it.
      const gone = (result.data ?? [])
        .map((ticket, index) => (ticket.details?.error === 'DeviceNotRegistered' ? chunk[index]?.to : null))
        .filter((token): token is string => typeof token === 'string');
      if (gone.length > 0) await sql`DELETE FROM push_tokens WHERE token = ANY(${gone}::text[])`;
    } catch {
      // Offline, or Expo unreachable: the phone hears on its next check instead.
    }
  }
}

/** Tells everyone in an album but `actorId`. Never throws; not awaited by callers. */
export function notifyAlbum(albumId: string, actorId: string, notice: Notice): void {
  void albumPeople(albumId)
    .then((people) => notifyPeople(people.filter((id) => id !== actorId), notice))
    .catch(() => {});
}

/** "Alex added 4 photos: Day two at the lake" */
export function addedText(actor: string, count: number, caption: string | null): string {
  const what = `${actor} added ${count === 1 ? 'a photo' : `${count} photos`}`;
  return caption ? `${what}: ${caption}` : what;
}
