import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');

/** The worker with a pretend browser around it. */
function worker(windows: string[] = []) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const shown: { title: string; body: string; url: string }[] = [];
  const did: string[] = [];
  const self = {
    skipWaiting: () => {},
    addEventListener: (name: string, handler: (event: unknown) => void) => (handlers[name] = handler),
    registration: {
      showNotification: async (title: string, options: { body: string; data: { url: string } }) => {
        shown.push({ title, body: options.body, url: options.data.url });
      },
    },
    clients: {
      matchAll: async () =>
        windows.map((url) => ({
          url,
          postMessage: (message: { url: string }) => did.push(`tell ${url} ${message.url}`),
          focus: async () => did.push(`focus ${url}`),
        })),
      openWindow: async (url: string) => did.push(`open ${url}`),
    },
  };
  runInNewContext(source, { self, URL });
  const fire = async (name: string, event: object) => {
    let work: Promise<unknown> | undefined;
    handlers[name]!({ ...event, waitUntil: (promise: Promise<unknown>) => (work = promise) });
    await work;
  };
  return {
    handlers,
    shown,
    did,
    push: (data?: unknown) =>
      fire('push', { data: data === undefined ? null : { json: () => (typeof data === 'string' ? JSON.parse(data) : data) } }),
    tap: (url: string) => fire('notificationclick', { notification: { close: () => {}, data: { url } } }),
  };
}

describe('the service worker', () => {
  it('does nothing but notifications', () => {
    assert.deepEqual(Object.keys(worker().handlers).sort(), ['notificationclick', 'push']);
  });

  it('shows what was sent, leading to where it happened', async () => {
    const sw = worker();
    await sw.push({ title: 'Lake', body: 'Sam: hi', albumId: 'a1', kind: 'comment' });
    await sw.push({ title: 'Lake', body: 'Sam on a photo: hi', albumId: 'a1', assetId: 'p1', kind: 'comment' });
    await sw.push({ title: 'Lake', body: 'Sam added 2 photos', albumId: 'a1', kind: 'added' });
    assert.deepEqual(sw.shown[0], { title: 'Lake', body: 'Sam: hi', url: '/albums/a1?tab=activity' });
    assert.deepEqual(sw.shown.slice(1).map((n) => n.url), ['/albums/a1?photo=p1&comments=1', '/albums/a1']);
  });

  it('shows something even when it cannot read what was sent', async () => {
    const sw = worker();
    await sw.push();
    await sw.push('{broken');
    assert.deepEqual(sw.shown.map((n) => [n.title, n.url]), [['Platen', '/albums'], ['Platen', '/albums']]);
  });

  it('uses the window that is open, and opens one otherwise', async () => {
    const open = worker(['https://p.example/s/key', 'https://p.example/settings']);
    await open.tap('/albums/a1');
    assert.deepEqual(open.did, ['tell https://p.example/settings /albums/a1', 'focus https://p.example/settings']);

    const shut = worker(['https://p.example/s/key']);
    await shut.tap('/albums/a1');
    assert.deepEqual(shut.did, ['open /albums/a1']);
  });
});
