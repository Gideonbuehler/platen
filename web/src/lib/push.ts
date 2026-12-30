import { api } from './api';
import { desktop } from './desktop';

/**
 * Notifications in this browser (standard Web Push). The worker that shows
 * them is web/public/sw.js.
 */

export type PushSupport =
  | 'ok'
  /** Browsers only allow notifications on https addresses. */
  | 'insecure'
  /** iPhones and iPads only allow them once Platen is on the Home Screen. */
  | 'home-screen'
  | 'old-ios'
  | 'unsupported';

export interface PushEnvironment {
  secure: boolean;
  userAgent: string;
  touchPoints: number;
  /** Opened from the Home Screen, or installed, rather than in a browser tab. */
  standalone: boolean;
  /** Whether the browser has everything it takes. */
  capable: boolean;
}

export function supportIn(env: PushEnvironment): PushSupport {
  if (!env.secure) return 'insecure';
  if (env.capable) return 'ok';
  // An iPad says it is a Mac; only the touch screen gives it away.
  const ios = /iPhone|iPad|iPod/.test(env.userAgent) || (/Macintosh/.test(env.userAgent) && env.touchPoints > 1);
  if (!ios) return 'unsupported';
  return env.standalone ? 'old-ios' : 'home-screen';
}

export function pushSupport(): PushSupport {
  return supportIn({
    secure: window.isSecureContext,
    userAgent: navigator.userAgent,
    touchPoints: navigator.maxTouchPoints,
    standalone:
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    // The desktop app's window has the parts, but no push service behind them.
    capable: !desktop && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  });
}

/** Whose notifications were turned on here, so that nobody else signing in gets them. */
const WANTED_KEY = 'platen.notifications';

function wantedBy(): string | null {
  try {
    return localStorage.getItem(WANTED_KEY);
  } catch {
    return null;
  }
}

function remember(userId: string | null): void {
  try {
    if (userId) localStorage.setItem(WANTED_KEY, userId);
    else localStorage.removeItem(WANTED_KEY);
  } catch {
    // Without storage nobody stays signed in here either.
  }
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration('/');
  return (await registration?.pushManager.getSubscription()) ?? null;
}

const toBase64Url = (bytes: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/** Subscribes this browser, or renews what is there, and tells the server. */
async function subscribe(publicKey: string): Promise<void> {
  await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  const { pushManager } = await navigator.serviceWorker.ready;

  let subscription = await pushManager.getSubscription();
  // Made for a key the server no longer has (a fresh database): it would never
  // receive anything, and stands in the way of a new one.
  const madeFor = subscription?.options.applicationServerKey;
  if (subscription && madeFor && toBase64Url(madeFor) !== publicKey) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  await api.subscribeBrowser(subscription.toJSON());
}

export async function notificationsOn(): Promise<boolean> {
  return Notification.permission === 'granted' && (await currentSubscription()) !== null;
}

/** Call straight from a tap: browsers only ask for permission then. */
export async function turnOnNotifications(userId: string): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission === 'denied') {
    throw new Error('Notifications from Platen are blocked. Allow them in your browser’s or phone’s settings, then try again.');
  }
  if (permission !== 'granted') throw new Error('Notifications were not allowed.');

  const { publicKey } = await api.webPush();
  if (!publicKey) throw new Error('Notifications are turned off on this server.');
  await subscribe(publicKey);
  remember(userId);
}

export async function turnOffNotifications(): Promise<void> {
  remember(null);
  const subscription = await currentSubscription();
  if (!subscription) return;
  // Either one is enough to end them; the server also drops a subscription
  // the browser has ended.
  const [local, server] = await Promise.allSettled([
    subscription.unsubscribe(),
    api.unsubscribeBrowser(subscription.endpoint),
  ]);
  if (local.status === 'rejected' && server.status === 'rejected') throw local.reason;
}

/** On sign-out. Never throws, and never keeps someone from signing out for long. */
export async function signOutNotifications(): Promise<void> {
  if (pushSupport() !== 'ok') return;
  await Promise.race([
    turnOffNotifications().catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 3_000)),
  ]);
}

/**
 * The session ended by itself, so the server can no longer be told. Ending the
 * subscription here is enough; signing in again as the same person renews it.
 */
export async function dropSubscription(): Promise<void> {
  if (pushSupport() !== 'ok') return;
  await (await currentSubscription())?.unsubscribe();
}

/** Once signed in: browsers now and then change or lose a subscription. */
export async function resumeNotifications(userId: string): Promise<void> {
  if (pushSupport() !== 'ok') return;
  if (wantedBy() !== userId) return dropSubscription();
  if (Notification.permission !== 'granted') return;
  const { publicKey } = await api.webPush();
  if (publicKey) await subscribe(publicKey);
}
