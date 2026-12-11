import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import type { Album, AlbumMirrorResult } from '@platen/shared';
import { bearer, createUser, registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

let h: Harness;
let owner: { token: string; id: string };
let friend: { token: string; id: string; email: string };

before(async () => {
  h = await setup();
  const admin = await registerFirstUser(h.app, 'mirror-owner@example.com');
  owner = { token: admin.accessToken, id: admin.user.id };
  const other = await createUser(h.app, owner.token, 'mirror-friend@example.com');
  friend = { token: other.accessToken, id: other.user.id, email: 'mirror-friend@example.com' };
});

after(async () => {
  await h.close();
});

const DEVICE = 'android-test-phone';

const mirror = (token: string, body: Record<string, unknown>) =>
  h.app.inject({ method: 'PUT', url: '/api/albums/mirrors', headers: bearer(token), payload: { deviceId: DEVICE, ...body } });

const unmirror = (token: string, sourceId: string, keep = false) =>
  h.app.inject({
    method: 'DELETE',
    url: `/api/albums/mirrors?deviceId=${DEVICE}&sourceId=${encodeURIComponent(sourceId)}${keep ? '&keep=true' : ''}`,
    headers: bearer(token),
  });

const albumAssets = async (token: string, albumId: string) =>
  (
    (await h.app.inject({ method: 'GET', url: `/api/albums/${albumId}/assets`, headers: bearer(token) })).json() as {
      items: { id: string }[];
    }
  ).items
    .map((item) => item.id)
    .sort();

const albums = async (token: string) =>
  (await h.app.inject({ method: 'GET', url: '/api/albums', headers: bearer(token) })).json() as Album[];

const photo = async (token = owner.token) => (await upload(h.app, token, uniqueBytes())).asset.id;

describe('a phone album mirrored as a Platen album', () => {
  let albumId: string;
  let p1: string;
  let p2: string;
  let p3: string;

  it('is made, private, with the person’s own photos only', async () => {
    [p1, p2] = [await photo(), await photo()];
    const theirs = await photo(friend.token);
    const response = await mirror(owner.token, { sourceId: 'bucket-1', name: 'Lake weekend', assetIds: [p1, p2, theirs] });
    assert.equal(response.statusCode, 200, response.body);
    const result = response.json() as AlbumMirrorResult;
    assert.equal(result.created, true);
    assert.equal(result.added, 2);
    albumId = result.album!.id;
    assert.deepEqual(result.album!.mirror, { deviceId: DEVICE, sourceId: 'bucket-1' });
    assert.deepEqual(result.album!.sharedWith, []);
    assert.deepEqual(await albumAssets(owner.token, albumId), [p1, p2].sort());
    assert.ok(result.album!.coverAssetId);
  });

  it('is the same album the next time, not a second one', async () => {
    const result = (await mirror(owner.token, { sourceId: 'bucket-1', name: 'Lake weekend', assetIds: [p1, p2] })).json() as AlbumMirrorResult;
    assert.equal(result.album!.id, albumId);
    assert.equal(result.created, false);
    assert.equal(result.added + result.removed, 0);
    assert.equal((await albums(owner.token)).filter((a) => a.name === 'Lake weekend').length, 1);
  });

  it('follows the phone album, but keeps photos added by hand', async () => {
    p3 = await photo();
    const byHand = await photo();
    await h.app.inject({
      method: 'POST',
      url: `/api/albums/${albumId}/assets`,
      headers: bearer(owner.token),
      payload: { assetIds: [byHand] },
    });

    // p2 taken out of the phone album, p3 put in.
    const result = (await mirror(owner.token, { sourceId: 'bucket-1', name: 'Lake weekend', assetIds: [p1, p3] })).json() as AlbumMirrorResult;
    assert.equal(result.added, 1);
    assert.equal(result.removed, 1);
    assert.deepEqual(await albumAssets(owner.token, albumId), [p1, p3, byHand].sort());
  });

  it('is renamed with the phone album, unless renamed in Platen', async () => {
    let result = (await mirror(owner.token, { sourceId: 'bucket-1', name: 'Lake trip', assetIds: [p1, p3] })).json() as AlbumMirrorResult;
    assert.equal(result.album!.name, 'Lake trip');

    await h.app.inject({ method: 'PATCH', url: `/api/albums/${albumId}`, headers: bearer(owner.token), payload: { name: 'Summer at the lake' } });
    result = (await mirror(owner.token, { sourceId: 'bucket-1', name: 'Lake trip 2026', assetIds: [p1, p3] })).json() as AlbumMirrorResult;
    assert.equal(result.album!.name, 'Summer at the lake');
  });

  it('keeps its album when an Android folder is renamed (a new id)', async () => {
    const result = (
      await mirror(owner.token, { sourceId: 'bucket-2', previousSourceId: 'bucket-1', name: 'Lake trip 2026', assetIds: [p1, p3] })
    ).json() as AlbumMirrorResult;
    assert.equal(result.album!.id, albumId);
    assert.equal(result.album!.mirror!.sourceId, 'bucket-2');
  });

  it('is shown as a mirror to its owner only', async () => {
    await h.app.inject({
      method: 'POST',
      url: `/api/albums/${albumId}/share`,
      headers: bearer(owner.token),
      payload: { email: friend.email },
    });
    const seen = (await albums(friend.token)).find((a) => a.id === albumId);
    assert.ok(seen);
    assert.equal(seen.mirror, null);
  });

  it('stays, as an ordinary album, when the phone album goes while it is shared', async () => {
    const response = await unmirror(owner.token, 'bucket-2');
    assert.equal(response.statusCode, 200, response.body);
    assert.equal((response.json() as { deleted: boolean }).deleted, false);
    const kept = (await albums(owner.token)).find((a) => a.id === albumId);
    assert.ok(kept);
    assert.equal(kept.mirror, null);
  });
});

describe('mirroring and albums made by hand', () => {
  it('takes over a hand-made album of the same name instead of making a twin', async () => {
    const mine = await photo();
    const made = await h.app.inject({
      method: 'POST',
      url: '/api/albums',
      headers: bearer(owner.token),
      payload: { name: 'Birthday', assetIds: [mine] },
    });
    const handMade = (made.json() as Album).id;
    const other = await photo();

    const result = (await mirror(owner.token, { sourceId: 'bucket-bday', name: ' birthday ', assetIds: [mine, other] })).json() as AlbumMirrorResult;
    assert.equal(result.adopted, true);
    assert.equal(result.album!.id, handMade);
    assert.equal(result.album!.name, 'Birthday');
    assert.deepEqual(await albumAssets(owner.token, handMade), [mine, other].sort());

    // The photo that was there first was put in by hand: the mirror never takes it out.
    await mirror(owner.token, { sourceId: 'bucket-bday', name: ' birthday ', assetIds: [] });
    assert.deepEqual(await albumAssets(owner.token, handMade), [mine]);
  });
});

describe('a hand-made album other people can see', () => {
  const handMade = async (name: string, assetIds: string[] = []) =>
    (
      await h.app.inject({ method: 'POST', url: '/api/albums', headers: bearer(owner.token), payload: { name, assetIds } })
    ).json() as Album;

  const share = (albumId: string) =>
    h.app.inject({
      method: 'POST',
      url: `/api/albums/${albumId}/share`,
      headers: bearer(owner.token),
      payload: { email: friend.email },
    });

  const invite = (albumId: string) =>
    h.app.inject({ method: 'POST', url: `/api/albums/${albumId}/invites`, headers: bearer(owner.token), payload: {} });

  const link = (albumId: string) =>
    h.app.inject({ method: 'POST', url: '/api/shares', headers: bearer(owner.token), payload: { albumId } });

  const added = async (albumId: string) =>
    (await h.sql`SELECT 1 FROM album_activity WHERE album_id = ${albumId} AND kind = 'added'`).length;

  for (const [how, open] of [
    ['when shared with someone', share],
    ['with a pending invitation', invite],
    ['with a public link', link],
  ] as const) {
    it(`is left alone ${how}: the folder gets its own private album`, async () => {
      const name = `Holiday ${how}`;
      const shown = await photo();
      const album = await handMade(name, [shown]);
      const opened = await open(album.id);
      assert.ok(opened.statusCode < 300, opened.body);
      const posts = await added(album.id);

      const inFolder = await photo();
      const body = { sourceId: `bucket-${how}`, name, assetIds: [shown, inFolder] };
      const result = (await mirror(owner.token, body)).json() as AlbumMirrorResult;
      assert.notEqual(result.album!.id, album.id);
      assert.equal(result.adopted, false);
      assert.equal(result.created, true);
      assert.deepEqual(result.album!.sharedWith, []);
      assert.deepEqual(await albumAssets(owner.token, result.album!.id), [shown, inFolder].sort());

      // Nothing went into the album people can see, and nobody was told.
      assert.deepEqual(await albumAssets(owner.token, album.id), [shown]);
      assert.equal(await added(album.id), posts);
      assert.ok(!(await albums(friend.token)).some((a) => a.id === result.album!.id));

      // The next sync finds the folder's own album again.
      const again = (await mirror(owner.token, body)).json() as AlbumMirrorResult;
      assert.equal(again.album!.id, result.album!.id);
      assert.equal(again.created, false);
      assert.equal((await albums(owner.token)).filter((a) => a.name === name).length, 2);
    });
  }

  it('is taken over once its invitation and link have run out: it is private again', async () => {
    const album = await handMade('Run out');
    await invite(album.id);
    await link(album.id);
    await h.sql`UPDATE album_invites SET expires_at = now() - interval '1 day' WHERE album_id = ${album.id}`;
    await h.sql`UPDATE share_links SET expires_at = now() - interval '1 day' WHERE album_id = ${album.id}`;
    const result = (
      await mirror(owner.token, { sourceId: 'bucket-run-out', name: 'Run out', assetIds: [await photo()] })
    ).json() as AlbumMirrorResult;
    assert.equal(result.adopted, true);
    assert.equal(result.album!.id, album.id);
  });

  it('does not stop a private one of the same name being taken over', async () => {
    const shared = await handMade('Two of these');
    await share(shared.id);
    const mine = await handMade('Two of these');
    const result = (
      await mirror(owner.token, { sourceId: 'bucket-two', name: 'Two of these', assetIds: [await photo()] })
    ).json() as AlbumMirrorResult;
    assert.equal(result.adopted, true);
    assert.equal(result.album!.id, mine.id);
  });

  it('keeps following the phone when it was a mirror first and shared after', async () => {
    const first = await photo();
    const { album } = (
      await mirror(owner.token, { sourceId: 'bucket-after', name: 'Shared after', assetIds: [first] })
    ).json() as AlbumMirrorResult;
    await share(album!.id);
    const second = await photo();
    const result = (
      await mirror(owner.token, { sourceId: 'bucket-after', name: 'Shared after', assetIds: [first, second] })
    ).json() as AlbumMirrorResult;
    assert.equal(result.album!.id, album!.id);
    assert.equal(result.added, 1);
    assert.deepEqual(await albumAssets(friend.token, album!.id), [first, second].sort());
    assert.equal(await added(album!.id), 1);
  });

  it('still becomes the mirror when the phone names it: its owner shared that folder into it', async () => {
    const album = await handMade('Old folder share');
    await share(album.id);
    const result = (
      await mirror(owner.token, { sourceId: 'bucket-old', name: 'Old folder', assetIds: [await photo()], albumId: album.id })
    ).json() as AlbumMirrorResult;
    assert.equal(result.adopted, true);
    assert.equal(result.album!.id, album.id);
  });
});

describe('a folder shared by hand before mirroring existed', () => {
  it('becomes the mirror of the album it fed, whatever that album is called now', async () => {
    const mine = await photo();
    const made = await h.app.inject({
      method: 'POST',
      url: '/api/albums',
      headers: bearer(owner.token),
      payload: { name: 'Our garden', assetIds: [mine] },
    });
    const albumId = (made.json() as Album).id;
    const result = (
      await mirror(owner.token, { sourceId: 'bucket-garden', name: 'Garden', assetIds: [mine], albumId })
    ).json() as AlbumMirrorResult;
    assert.equal(result.adopted, true);
    assert.equal(result.album!.id, albumId);
    assert.equal(result.album!.name, 'Our garden');
  });

  it('does not take someone else’s album', async () => {
    const theirs = await h.app.inject({
      method: 'POST',
      url: '/api/albums',
      headers: bearer(friend.token),
      payload: { name: 'Not yours' },
    });
    const result = (
      await mirror(owner.token, {
        sourceId: 'bucket-theirs',
        name: 'Elsewhere',
        assetIds: [],
        albumId: (theirs.json() as Album).id,
        allowEmpty: true,
      })
    ).json() as AlbumMirrorResult;
    assert.notEqual(result.album!.id, (theirs.json() as Album).id);
    assert.equal(result.created, true);
  });
});

describe('a phone album with nothing in Platen yet', () => {
  it('makes no album from photos that are not the person’s own', async () => {
    const theirs = await photo(friend.token);
    const result = (await mirror(owner.token, { sourceId: 'bucket-saved', name: 'Saved from Sam', assetIds: [theirs] })).json() as AlbumMirrorResult;
    assert.equal(result.album, null);
    assert.ok(!(await albums(owner.token)).some((a) => a.name === 'Saved from Sam'));
  });

  it('makes an empty album when its photos wait for backup, and deletes it when the phone album goes', async () => {
    const result = (
      await mirror(owner.token, { sourceId: 'bucket-new', name: 'New folder', assetIds: [], allowEmpty: true })
    ).json() as AlbumMirrorResult;
    assert.equal(result.created, true);
    assert.equal(result.album!.assetCount, 0);

    const gone = await unmirror(owner.token, 'bucket-new');
    assert.equal((gone.json() as { deleted: boolean }).deleted, true);
    assert.ok(!(await albums(owner.token)).some((a) => a.id === result.album!.id));
  });

  it('keeps the album when the person only stops mirroring it', async () => {
    const p = await photo();
    const result = (await mirror(owner.token, { sourceId: 'bucket-keep', name: 'Keep me', assetIds: [p] })).json() as AlbumMirrorResult;
    const stopped = await unmirror(owner.token, 'bucket-keep', true);
    assert.equal((stopped.json() as { deleted: boolean }).deleted, false);
    const kept = (await albums(owner.token)).find((a) => a.id === result.album!.id);
    assert.ok(kept);
    assert.equal(kept.mirror, null);
  });

  it('refuses requests without a device or album id', async () => {
    const response = await h.app.inject({
      method: 'PUT',
      url: '/api/albums/mirrors',
      headers: bearer(owner.token),
      payload: { name: 'x', assetIds: [] },
    });
    assert.equal(response.statusCode, 400);
  });
});
