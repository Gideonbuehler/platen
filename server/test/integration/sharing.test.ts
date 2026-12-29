import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { bearer, createUser, registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

let h: Harness;
let owner: { token: string; id: string };

before(async () => {
  h = await setup();
  const admin = await registerFirstUser(h.app);
  owner = { token: admin.accessToken, id: admin.user.id };
});

after(async () => {
  await h.close();
});

const api = (token: string | null) => ({
  get: (url: string) => h.app.inject({ method: 'GET', url, headers: token ? bearer(token) : {} }),
  post: (url: string, payload: unknown = {}) =>
    h.app.inject({ method: 'POST', url, headers: token ? bearer(token) : {}, payload: payload as object }),
  put: (url: string, payload: unknown) =>
    h.app.inject({ method: 'PUT', url, headers: token ? bearer(token) : {}, payload: payload as object }),
  del: (url: string, payload?: unknown) =>
    h.app.inject({ method: 'DELETE', url, headers: token ? bearer(token) : {}, ...(payload ? { payload: payload as object } : {}) }),
});

/** Pushes sent to Expo while `run` runs, by token. */
async function capturePushes(run: () => Promise<void>, expected: number): Promise<{ to: string; body: string; data: Record<string, unknown> }[]> {
  const sent: { to: string; body: string; data: Record<string, unknown> }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith('https://exp.host/')) return realFetch(input, init);
    const messages = JSON.parse(String(init?.body)) as { to: string; body: string; data: Record<string, unknown> }[];
    sent.push(...messages);
    return new Response(JSON.stringify({ data: messages.map(() => ({ status: 'ok' })) }), { status: 200 });
  }) as typeof fetch;
  try {
    await run();
    // Notifications go out after the response, without being awaited.
    for (let i = 0; i < 50 && sent.length < expected; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    globalThis.fetch = realFetch;
  }
  return sent;
}

describe('a shared album', () => {
  let albumId: string;
  let ownerPhoto: string;
  let token: string;
  let member: { token: string; id: string };

  it('makes an invitation link anyone can look at', async () => {
    ownerPhoto = (await upload(h.app, owner.token, uniqueBytes())).asset.id;
    const album = await api(owner.token).post('/api/albums', { name: 'Lake weekend', assetIds: [ownerPhoto] });
    assert.equal(album.statusCode, 201, album.body);
    albumId = (album.json() as { id: string }).id;

    const invite = await api(owner.token).post(`/api/albums/${albumId}/invites`, {});
    assert.equal(invite.statusCode, 200, invite.body);
    token = (invite.json() as { token: string }).token;

    const info = await api(null).get(`/api/invites/${token}`);
    assert.equal(info.statusCode, 200, info.body);
    assert.deepEqual(
      { ...(info.json() as object), albumId: undefined },
      { albumId: undefined, albumName: 'Lake weekend', invitedBy: 'Admin', assetCount: 1, canEdit: true, hasCover: true, canRegister: true },
    );
    assert.equal((await api(null).get('/api/invites/not-a-real-token-at-all')).statusCode, 404);
  });

  it('lets someone without an account sign up through it, sign-ups off, and joins them', async () => {
    const signup = await api(null).post('/api/auth/register', {
      email: 'sam@example.com',
      password: 'correct-horse',
      name: 'Sam',
      inviteToken: token,
    });
    assert.equal(signup.statusCode, 201, signup.body);
    const body = signup.json() as { accessToken: string; user: { id: string } };
    member = { token: body.accessToken, id: body.user.id };

    const albums = (await api(member.token).get('/api/albums')).json() as {
      id: string;
      ownerName: string;
      canEdit: boolean;
    }[];
    const album = albums.find((item) => item.id === albumId);
    assert.ok(album, 'the album is not in their list');
    assert.equal(album.ownerName, 'Admin');
    assert.equal(album.canEdit, true);

    // Without an invitation, sign-ups stay closed.
    const closed = await api(null).post('/api/auth/register', { email: 'x@example.com', password: 'correct-horse', name: 'X' });
    assert.equal(closed.statusCode, 403);
  });

  it('shows photos added with a caption in the feed, and tells the owner', async () => {
    const pushToken = 'ExponentPushToken[owner-phone-0001]';
    assert.equal((await api(owner.token).post('/api/notifications/token', { token: pushToken, platform: 'android' })).statusCode, 204);

    const memberPhoto = (await upload(h.app, member.token, uniqueBytes())).asset.id;
    const pushes = await capturePushes(async () => {
      const added = await api(member.token).post(`/api/albums/${albumId}/assets`, {
        assetIds: [memberPhoto],
        caption: 'Sunset from the dock',
      });
      assert.equal(added.statusCode, 200, added.body);
    }, 1);
    assert.equal(pushes.length, 1);
    assert.equal(pushes[0]!.to, pushToken);
    assert.equal(pushes[0]!.body, 'Sam added a photo: Sunset from the dock');
    assert.equal(pushes[0]!.data.albumId, albumId);

    const feed = (await api(owner.token).get(`/api/albums/${albumId}/activity`)).json() as {
      items: { kind: string; body: string | null; user: { name: string } | null; assets: { id: string }[] }[];
    };
    const post = feed.items.find((item) => item.kind === 'added');
    assert.ok(post, 'no post in the feed');
    assert.equal(post.body, 'Sunset from the dock');
    assert.equal(post.user?.name, 'Sam');
    assert.deepEqual(post.assets.map((asset) => asset.id), [memberPhoto]);
    assert.ok(feed.items.some((item) => item.kind === 'joined' && item.user?.name === 'Sam'));

    // The owner can open what someone else added.
    const original = await api(owner.token).get(`/api/assets/${memberPhoto}/original`);
    assert.equal(original.statusCode, 200);
  });

  it('gathers photos filed while they upload into one post, and tells people once', async () => {
    const me = api(member.token);
    const batch = 'b7a1c0de-0000-4000-8000-000000000001';
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await upload(h.app, member.token, uniqueBytes())).asset.id);
    const file = (assetIds: string[], done: boolean) =>
      me.post(`/api/albums/${albumId}/assets`, { assetIds, batch: { id: batch, done } });

    const pushes = await capturePushes(async () => {
      assert.equal((await file([ids[0]!], false)).statusCode, 200);
      assert.equal((await file([ids[1]!], false)).statusCode, 200);
      assert.equal((await file([ids[2]!], true)).statusCode, 200);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }, 1);
    assert.equal(pushes.length, 1);
    assert.match(pushes[0]!.body, /3 photos/);

    const feed = (await api(owner.token).get(`/api/albums/${albumId}/activity`)).json() as {
      items: { id: string; assetCount: number }[];
    };
    assert.deepEqual(feed.items.filter((item) => item.id === batch).map((item) => item.assetCount), [3]);

    // Someone else's batch cannot be written into, or announced.
    const mine = (await upload(h.app, owner.token, uniqueBytes())).asset.id;
    await api(owner.token).post(`/api/albums/${albumId}/assets`, { assetIds: [mine], batch: { id: batch, done: false } });
    const after = (await api(owner.token).get(`/api/albums/${albumId}/activity`)).json() as typeof feed;
    assert.deepEqual(after.items.filter((item) => item.id === batch).map((item) => item.assetCount), [3]);
    await me.del(`/api/albums/${albumId}/assets`, { assetIds: ids });
    await api(owner.token).del(`/api/albums/${albumId}/assets`, { assetIds: [mine] });
  });

  it('takes comments and reactions on a photo', async () => {
    const memberPhoto = (
      (await api(owner.token).get(`/api/albums/${albumId}/assets`)).json() as { items: { id: string; ownerId: string }[] }
    ).items.find((asset) => asset.ownerId === member.id)!.id;

    const comment = await api(owner.token).post(`/api/albums/${albumId}/comments`, { body: 'Gorgeous', assetId: memberPhoto });
    assert.equal(comment.statusCode, 201, comment.body);

    const reacted = await api(owner.token).put(`/api/albums/${albumId}/assets/${memberPhoto}/reaction`, { emoji: '❤️' });
    assert.equal(reacted.statusCode, 200, reacted.body);
    assert.deepEqual(reacted.json(), [{ emoji: '❤️', count: 1, mine: true, names: ['Admin'] }]);
    const refused = await api(owner.token).put(`/api/albums/${albumId}/assets/${memberPhoto}/reaction`, { emoji: '🍕' });
    assert.equal(refused.statusCode, 400);

    const social = (await api(member.token).get(`/api/albums/${albumId}/assets/${memberPhoto}/social`)).json() as {
      addedBy: { name: string };
      caption: string;
      reactions: { mine: boolean }[];
      comments: { body: string; user: { name: string } }[];
    };
    assert.equal(social.addedBy.name, 'Sam');
    assert.equal(social.caption, 'Sunset from the dock');
    assert.equal(social.reactions[0]!.mine, false);
    assert.deepEqual(social.comments.map((c) => [c.user.name, c.body]), [['Admin', 'Gorgeous']]);
  });

  it('lists what others did, for a phone that asks instead of receiving pushes', async () => {
    const since = new Date(Date.now() - 60_000).toISOString();
    const forMember = (await api(member.token).get(`/api/notifications/activity?since=${since}`)).json() as {
      kind: string;
      userName: string;
      body: string;
    }[];
    // Their own post and joining are not news to them; the owner's comment is.
    assert.deepEqual(forMember.map((n) => [n.kind, n.userName, n.body]), [['comment', 'Admin', 'Gorgeous']]);
  });

  it('lets someone it is shared with take out only their own photos, and leave', async () => {
    const out = await api(member.token).del(`/api/albums/${albumId}/assets`, { assetIds: [ownerPhoto] });
    assert.equal(out.statusCode, 204);
    const still = (await api(owner.token).get(`/api/albums/${albumId}/assets`)).json() as { items: { id: string }[] };
    assert.ok(still.items.some((asset) => asset.id === ownerPhoto), 'they removed the owner’s photo');

    assert.equal((await api(member.token).del(`/api/albums/${albumId}/share/${member.id}`)).statusCode, 204);
    assert.equal((await api(member.token).get(`/api/albums/${albumId}`)).statusCode, 403);
  });

  it('lets an existing account join with the link', async () => {
    const other = await createUser(h.app, owner.token, 'robin@example.com');
    const joined = await api(other.accessToken).post(`/api/invites/${token}/accept`);
    assert.equal(joined.statusCode, 200, joined.body);
    assert.equal((joined.json() as { albumId: string }).albumId, albumId);
    assert.equal((await api(other.accessToken).get(`/api/albums/${albumId}`)).statusCode, 200);
  });
});
