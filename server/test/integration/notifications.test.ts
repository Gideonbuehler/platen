/**
 * Notifications only for what really happened: the ways people were told
 * something was added to a shared album when nothing was.
 */
import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import type { ActivityNotice, ActivityPage, AlbumMirrorResult } from '@platen/shared';
import { bearer, createUser, registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

let h: Harness;
/** Adds the photos. */
let sam: { token: string; id: string };
/** Is told about them. */
let robin: { token: string; id: string; email: string };

before(async () => {
  h = await setup();
  const admin = await registerFirstUser(h.app, 'sam@example.com');
  sam = { token: admin.accessToken, id: admin.user.id };
  const other = await createUser(h.app, sam.token, 'robin@example.com');
  robin = { token: other.accessToken, id: other.user.id, email: 'robin@example.com' };
});

after(async () => {
  await h.close();
});

const call = async <T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, token: string, payload?: object): Promise<T> => {
  const response = await h.app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });
  assert.ok(response.statusCode < 300, `${method} ${url}: ${response.statusCode} ${response.body}`);
  return (response.body ? response.json() : undefined) as T;
};
const photo = async () => (await upload(h.app, sam.token, uniqueBytes())).asset.id;
const newAlbum = async (name: string, assetIds: string[] = []) =>
  (await call<{ id: string }>('POST', '/api/albums', sam.token, { name, assetIds })).id;
const shareWithRobin = (albumId: string) =>
  call('POST', `/api/albums/${albumId}/share`, sam.token, { email: robin.email, canEdit: true });
const add = (albumId: string, assetIds: string[]) =>
  call('POST', `/api/albums/${albumId}/assets`, sam.token, { assetIds });
const newsSince = (since: string) =>
  call<ActivityNotice[]>('GET', `/api/notifications/activity?since=${encodeURIComponent(since)}`, robin.token);

describe('what a phone that asks is told', () => {
  it('is told about the same photos once, not at every check', async () => {
    const start = new Date(Date.now() - 1000).toISOString();
    const albumId = await newAlbum('Once');
    await shareWithRobin(albumId);
    await add(albumId, [await photo()]);
    // Postgres keeps microseconds, and an ISO string from JavaScript only has
    // milliseconds: the moment a phone sends back is a little before the one stored.
    await h.sql`
      UPDATE album_activity SET created_at = date_trunc('milliseconds', created_at) + interval '456 microseconds'
      WHERE album_id = ${albumId}
    `;

    const first = await newsSince(start);
    assert.deepEqual(first.map((n) => [n.kind, n.albumName, n.count]), [['added', 'Once', 1]]);

    // The app remembers the newest notice it showed, and asks from there.
    const again = await newsSince(first[0]!.createdAt);
    assert.deepEqual(again, [], 'the same notice came back');

    // And something new still gets through.
    await add(albumId, [await photo(), await photo()]);
    assert.deepEqual((await newsSince(first[0]!.createdAt)).map((n) => n.count), [2]);
  });

  it('is not told what happened before joining', async () => {
    const start = new Date(Date.now() - 1000).toISOString();
    const albumId = await newAlbum('Old news');
    await add(albumId, [await photo(), await photo()]);
    await shareWithRobin(albumId);
    assert.deepEqual((await newsSince(start)).filter((n) => n.albumId === albumId), []);

    await add(albumId, [await photo()]);
    assert.deepEqual(
      (await newsSince(start)).filter((n) => n.albumId === albumId).map((n) => n.count),
      [1],
    );
  });

  it('is told only of photos that are still there', async () => {
    const start = new Date(Date.now() - 1000).toISOString();
    const albumId = await newAlbum('Second thoughts');
    await shareWithRobin(albumId);
    const [kept, taken, trashed, only] = [await photo(), await photo(), await photo(), await photo()];
    await add(albumId, [taken, trashed, kept]);
    await add(albumId, [only]);
    await call('DELETE', `/api/albums/${albumId}/assets`, sam.token, { assetIds: [taken, only] });
    await h.sql`UPDATE assets SET deleted_at = now() WHERE id = ${trashed}`;

    const news = (await newsSince(start)).filter((n) => n.albumId === albumId);
    assert.deepEqual(news.map((n) => [n.count, n.assetId]), [[1, kept]]);
  });
});

describe('a shared album that mirrors a phone album', () => {
  const mirror = (assetIds: string[]) =>
    call<AlbumMirrorResult>('PUT', '/api/albums/mirrors', sam.token, {
      deviceId: 'phone-1',
      sourceId: 'bucket-1',
      name: 'Garden',
      assetIds,
    });

  it('announces each photo once, however often it leaves the phone album and comes back', async () => {
    const start = new Date(Date.now() - 1000).toISOString();
    const [p1, p2] = [await photo(), await photo()];
    const albumId = (await mirror([p1, p2])).album!.id;
    await shareWithRobin(albumId);
    const news = async () => (await newsSince(start)).filter((n) => n.albumId === albumId);
    assert.deepEqual(await news(), [], 'photos there before it was shared are not news');

    // The phone gives its photos new ids (Android rebuilds its index), so for
    // a sync or two they are not recognised, then they are again.
    await mirror([]);
    await mirror([p1]);
    const back = await mirror([p1, p2]);
    assert.equal(back.added, 1, 'it is back in the album');
    assert.deepEqual(await news(), [], 'the same photos were announced again');

    // A photo that is new to the album is still news, and the feed has only that.
    const p3 = await photo();
    await mirror([p1, p2, p3]);
    assert.deepEqual((await news()).map((n) => [n.kind, n.count, n.assetId]), [['added', 1, p3]]);
    const feed = await call<ActivityPage>('GET', `/api/albums/${albumId}/activity`, robin.token);
    assert.deepEqual(feed.items.map((item) => [item.kind, item.assetCount]), [['added', 1]]);
  });
});
