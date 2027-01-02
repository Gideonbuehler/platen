import { strict as assert } from 'node:assert';
import { createDecipheriv, createECDH, hkdfSync, randomBytes, type ECDH } from 'node:crypto';
import { existsSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import { bearer, createUser, registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

interface Person {
  token: string;
  id: string;
}

let h: Harness;
let owner: Person;
let member: Person;
let albumId: string;
let photoId: string;
let transport: typeof import('../../src/services/webPush.js').transport;
let config: typeof import('../../src/config.js').config;

const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: Person | null, payload?: object) =>
  h.app.inject({ method, url, headers: who ? bearer(who.token) : {}, ...(payload ? { payload } : {}) });

/** A pretend browser: its subscription, and the means to read what it is sent. */
function browser(name: string) {
  const ecdh: ECDH = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    endpoint: `https://push.example.com/${name}`,
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') },
    read(body: Buffer): Record<string, unknown> {
      const salt = body.subarray(0, 16);
      const sender = body.subarray(21, 86);
      const info = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), sender]);
      const secret = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(sender), auth, info, 32));
      const key = Buffer.from(hkdfSync('sha256', secret, salt, 'Content-Encoding: aes128gcm\0', 16));
      const nonce = Buffer.from(hkdfSync('sha256', secret, salt, 'Content-Encoding: nonce\0', 12));
      const decipher = createDecipheriv('aes-128-gcm', key, nonce);
      decipher.setAuthTag(body.subarray(-16));
      const text = Buffer.concat([decipher.update(body.subarray(86, -16)), decipher.final()]);
      assert.equal(text.at(-1), 2);
      return JSON.parse(text.subarray(0, -1).toString('utf8')) as Record<string, unknown>;
    },
  };
}

const subscribe = (who: Person, b: { endpoint: string; keys: object }) =>
  call('POST', '/api/notifications/web', who, { endpoint: b.endpoint, keys: b.keys });

const stored = async (who: Person): Promise<string[]> =>
  (await h.sql<{ endpoint: string }[]>`
    SELECT endpoint FROM web_push_subscriptions WHERE user_id = ${who.id} ORDER BY endpoint
  `).map((row) => row.endpoint);

/** What is posted while `run` runs, answered with `status`. */
async function capture(run: () => Promise<unknown>, expected: number, status = 201) {
  const sent: { endpoint: string; authorization: string; body: Buffer }[] = [];
  const real = transport.post;
  transport.post = async (endpoint, authorization, body) => {
    sent.push({ endpoint, authorization, body });
    return status;
  };
  try {
    await run();
    // Notices go out after the response; when none should, give one time to.
    const until = Date.now() + (expected ? 3_000 : 250);
    while (Date.now() < until && (!expected || sent.length < expected)) await new Promise((r) => setTimeout(r, 20));
    // And what follows from the answer.
    await new Promise((r) => setTimeout(r, 50));
  } finally {
    transport.post = real;
  }
  assert.equal(sent.length, expected);
  return sent;
}

const comment = (body: string, assetId?: string) => async () => {
  const response = await call('POST', `/api/albums/${albumId}/comments`, member, { body, assetId });
  assert.equal(response.statusCode, 201, response.body);
};

before(async () => {
  h = await setup();
  ({ transport } = await import('../../src/services/webPush.js'));
  ({ config } = await import('../../src/config.js'));
  const admin = await registerFirstUser(h.app);
  owner = { token: admin.accessToken, id: admin.user.id };
  const robin = await createUser(h.app, owner.token, 'robin@example.com');
  member = { token: robin.accessToken, id: robin.user.id };
  photoId = (await upload(h.app, owner.token, uniqueBytes())).asset.id;
  albumId = (await call('POST', '/api/albums', owner, { name: 'Lake', assetIds: [photoId] })).json<{ id: string }>().id;
  await h.sql`INSERT INTO album_users (album_id, user_id) VALUES (${albumId}, ${member.id})`;
});

beforeEach(async () => {
  await h.sql`DELETE FROM web_push_subscriptions`;
});

after(async () => {
  await h.close();
});

describe('web push', () => {
  it('makes one key pair by itself and keeps it', async () => {
    const ask = async () => (await call('GET', '/api/notifications/web', owner)).json<{ publicKey: string }>().publicKey;
    const keys = await Promise.all([ask(), ask(), ask()]);
    assert.equal(new Set([...keys, await ask()]).size, 1);
    assert.equal(Buffer.from(keys[0]!, 'base64url').length, 65);
    assert.equal((await call('GET', '/api/notifications/web', null)).statusCode, 401);
  });

  it('refuses addresses inside the network and keys that are none', async () => {
    const good = browser('x');
    for (const endpoint of ['http://push.example.com/x', 'https://192.168.1.1/x', 'https://localhost/x', 'https://[::1]/']) {
      assert.equal((await subscribe(owner, { ...good, endpoint })).statusCode, 400, endpoint);
    }
    assert.equal((await subscribe(owner, { ...good, keys: { ...good.keys, auth: 'c2hvcnQ' } })).statusCode, 400);
    assert.equal((await subscribe(owner, { ...good, keys: { ...good.keys, p256dh: 'c2hvcnQ' } })).statusCode, 400);
    assert.deepEqual(await stored(owner), []);
  });

  it('tells the others in the album, on each of their browsers, encrypted', async () => {
    const phone = browser('phone');
    const laptop = browser('laptop');
    for (const b of [phone, laptop]) assert.equal((await subscribe(owner, b)).statusCode, 204);
    await subscribe(member, browser('own'));

    const sent = await capture(comment('Look at that', photoId), 2);
    const toPhone = sent.find((push) => push.endpoint === phone.endpoint)!;
    assert.match(toPhone.authorization, /^vapid t=.+, k=.+/);
    assert.deepEqual(phone.read(toPhone.body), {
      title: 'Lake',
      body: 'robin on a photo: Look at that',
      albumId,
      assetId: photoId,
      kind: 'comment',
    });
  });

  it('tells about reactions, and keeps a long comment within what a push holds', async () => {
    const b = browser('phone');
    await subscribe(owner, b);
    const [reaction] = await capture(
      () => call('PUT', `/api/albums/${albumId}/assets/${photoId}/reaction`, member, { emoji: '❤️' }),
      1,
    );
    assert.equal(b.read(reaction!.body).kind, 'reaction');

    const [long] = await capture(comment('😀'.repeat(1000)), 1);
    assert.ok(long!.body.length <= 4096);
    assert.match(String(b.read(long!.body).body), /…$/);
  });

  it('says nothing of a locked album', async () => {
    const b = browser('phone');
    await subscribe(owner, b);
    const { notifyPeople } = await import('../../src/services/notify.js');
    await h.sql`UPDATE albums SET password_hash = 'x' WHERE id = ${albumId}`;
    try {
      const [push] = await capture(
        () => notifyPeople([owner.id], { title: 'Lake', body: 'robin: secret', data: { albumId, assetId: photoId, kind: 'comment' } }),
        1,
      );
      assert.deepEqual(b.read(push!.body), {
        title: 'Platen',
        body: 'Something new in a locked album',
        albumId,
        kind: 'comment',
      });
    } finally {
      await h.sql`UPDATE albums SET password_hash = NULL WHERE id = ${albumId}`;
    }
  });

  it('forgets a browser that is gone, and only then', async () => {
    const age = () => h.sql`UPDATE web_push_subscriptions SET updated_at = now() - interval '1 hour'`;
    // It is dropped a moment after the answer, longer on a busy machine.
    const forgotten = async () => {
      const until = Date.now() + 3_000;
      while ((await stored(owner)).length > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
      assert.equal((await stored(owner)).length, 0);
    };
    await subscribe(owner, browser('phone'));
    // Google can say so of one that is seconds old, and then deliver.
    await capture(comment('zero'), 1, 410);
    await age();
    await capture(comment('one'), 1, 500);
    assert.equal((await stored(owner)).length, 1);
    await capture(comment('two'), 1, 410);
    await forgotten();
    await subscribe(owner, browser('phone'));
    await age();
    await capture(comment('three'), 1, 404);
    await forgotten();
  });

  it('moves with whoever signs in, and ends only for its own person', async () => {
    const b = browser('shared');
    await subscribe(owner, b);
    await subscribe(member, b);
    assert.deepEqual([await stored(owner), await stored(member)], [[], [b.endpoint]]);
    await call('DELETE', '/api/notifications/web', owner, { endpoint: b.endpoint });
    assert.equal((await stored(member)).length, 1);
    assert.equal((await call('DELETE', '/api/notifications/web', member, { endpoint: b.endpoint })).statusCode, 204);
    assert.equal((await stored(member)).length, 0);
  });

  it('keeps the newest twenty browsers of a person', async () => {
    for (let i = 0; i < 22; i++) await subscribe(owner, browser(`b${String(i).padStart(2, '0')}`));
    const left = await stored(owner);
    assert.equal(left.length, 20);
    assert.ok(left[0]!.endsWith('b02'));
  });

  it('sends nothing with notifications off', async () => {
    await subscribe(owner, browser('phone'));
    config.PUSH_NOTIFICATIONS = false;
    try {
      assert.deepEqual((await call('GET', '/api/notifications/web', owner)).json(), { publicKey: null });
      await capture(comment('quiet'), 0);
    } finally {
      config.PUSH_NOTIFICATIONS = true;
    }
  });

  it('serves the worker so that a new one is noticed', { skip: !existsSync(new URL('../../public/sw.js', import.meta.url)) }, async () => {
    const response = await h.app.inject({ method: 'GET', url: '/sw.js' });
    assert.equal(response.statusCode, 200);
    assert.match(String(response.headers['content-type']), /javascript/);
    assert.equal(response.headers['cache-control'], 'no-cache');
    assert.match(String(response.headers['content-security-policy']), /script-src 'self'/);
  });
});
