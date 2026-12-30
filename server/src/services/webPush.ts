import { sql } from '../db/index.js';
import { createVapidKeys, encryptPush, postPush, vapidHeader, type PushKeys, type VapidKeys } from '../lib/web-push.js';
import type { Notice } from './notify.js';

/**
 * The same notices as on the phones, in people's browsers. Each browser hands
 * over an address at its maker's push service (Google, Apple, Mozilla,
 * Microsoft) and the keys to encrypt with, so that service only passes on what
 * it cannot read.
 */

/** Browsers per person; past this the ones not heard from the longest go. */
const MAX_BROWSERS = 20;
/** A push holds 4 KB. A long comment is cut; the rest is in the album. */
const MAX_BODY = 500;
const MAX_TITLE = 100;

/** How pushes leave the server; the tests listen in here. */
export const transport = { post: postPush };

/** This server's key pair, made the first time it is asked for. */
export async function vapidKeys(): Promise<VapidKeys> {
  const stored = async () => {
    const [row] = await sql<{ public_key: string; private_key: string }[]>`
      SELECT public_key, private_key FROM web_push_keys
    `;
    return row && { publicKey: row.public_key, privateKey: row.private_key };
  };
  const existing = await stored();
  if (existing) return existing;

  const made = createVapidKeys();
  // Two at once: the first one's stay, and both use those.
  await sql`
    INSERT INTO web_push_keys (public_key, private_key) VALUES (${made.publicKey}, ${made.privateKey})
    ON CONFLICT DO NOTHING
  `;
  return (await stored())!;
}

export async function subscribeBrowser(userId: string, endpoint: string, keys: PushKeys): Promise<void> {
  // A subscription belongs to one browser; signing in as someone else on it moves it.
  await sql`
    INSERT INTO web_push_subscriptions (endpoint, user_id, p256dh, auth)
    VALUES (${endpoint}, ${userId}, ${keys.p256dh}, ${keys.auth})
    ON CONFLICT (endpoint) DO UPDATE
      SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, updated_at = now()
  `;
  await sql`
    DELETE FROM web_push_subscriptions WHERE endpoint IN (
      SELECT endpoint FROM web_push_subscriptions WHERE user_id = ${userId}
      ORDER BY updated_at DESC OFFSET ${MAX_BROWSERS}
    )
  `;
}

export async function unsubscribeBrowser(userId: string, endpoint: string): Promise<void> {
  await sql`DELETE FROM web_push_subscriptions WHERE endpoint = ${endpoint} AND user_id = ${userId}`;
}

const cut = (text: string, length: number): string => {
  const letters = [...text];
  return letters.length > length ? `${letters.slice(0, length - 1).join('')}…` : text;
};

export interface BrowserSubscription extends PushKeys {
  endpoint: string;
}

export async function browsersOf(userIds: string[]): Promise<BrowserSubscription[]> {
  return sql<BrowserSubscription[]>`
    SELECT endpoint, p256dh, auth FROM web_push_subscriptions WHERE user_id = ANY(${userIds}::uuid[])
  `;
}

/** Sends a notice to these browsers. One that cannot be reached holds up none of the others. */
export async function pushToBrowsers(browsers: BrowserSubscription[], notice: Notice): Promise<void> {
  if (browsers.length === 0) return;
  const keys = await vapidKeys();
  const message = JSON.stringify({
    title: cut(notice.title, MAX_TITLE),
    body: cut(notice.body, MAX_BODY),
    albumId: notice.data.albumId,
    assetId: notice.data.assetId,
    kind: notice.data.kind,
  });
  await Promise.all(
    browsers.map(async (browser) => {
      try {
        const status = await transport.post(
          browser.endpoint,
          await vapidHeader(browser.endpoint, keys),
          encryptPush(browser, message),
        );
        // Turned off in the browser, or the browser is gone: forget it. Google
        // also says so now and then in a subscription's first seconds, which
        // passes, so a new one gets the benefit of the doubt.
        if (status === 404 || status === 410) {
          await sql`
            DELETE FROM web_push_subscriptions
            WHERE endpoint = ${browser.endpoint} AND updated_at < now() - interval '1 minute'
          `;
        }
      } catch {
        // Offline, or the push service unreachable: this one is missed.
      }
    }),
  );
}
