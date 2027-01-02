import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { bearer, createUser, multipartBody, registerFirstUser, setup, uniqueBytes, type Harness } from '../helpers.js';

let h: Harness;
let token: string;
let other: string;
let key: string;
let keyId: string;
const PASSWORD = 'correct-horse';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (method: 'GET' | 'POST' | 'DELETE' | 'PATCH', url: string, as: string, payload?: object): Promise<{ status: number; json: any }> => {
  const response = await h.app.inject({ method, url, headers: bearer(as), ...(payload ? { payload } : {}) });
  return { status: response.statusCode, json: response.body ? response.json() : null };
};
const send = async (data: Buffer, { filename = 'IMG_0001.JPG', contentType = 'image/jpeg', header = `Bearer ${key}` } = {}) => {
  const { payload, headers } = multipartBody({ filename, contentType, data });
  const response = await h.app.inject({
    method: 'POST', url: '/api/phone-backup', headers: { ...headers, authorization: header }, payload,
  });
  return { status: response.statusCode, json: response.json() };
};
const library = async () =>
  (await call('GET', '/api/assets', token)).json.items as { id: string; originalFilename: string; mimeType: string }[];

before(async () => {
  h = await setup();
  token = (await registerFirstUser(h.app)).accessToken;
  other = (await createUser(h.app, token, 'other@example.com')).accessToken;
});
after(() => h.close());

describe('backup from an iPhone shortcut', () => {
  it('makes a key for the account password only, and shows it once', async () => {
    assert.equal((await call('POST', '/api/phone-backup/keys', token, { name: 'iPhone', password: 'wrong' })).status, 403);
    const { status, json } = await call('POST', '/api/phone-backup/keys', token, { name: 'iPhone', password: PASSWORD });
    assert.equal(status, 201);
    ({ key, id: keyId } = json);
    const list = await call('GET', '/api/phone-backup/keys', token);
    assert.deepEqual([list.json.length, list.json[0].lastUsedAt, 'key' in list.json[0]], [1, null, false]);
    assert.equal(JSON.stringify(await h.sql`SELECT * FROM backup_keys`).includes(key), false);
    assert.deepEqual((await call('GET', '/api/phone-backup/keys', other)).json, []);
  });

  it('adds photos, once each', async () => {
    const photo = uniqueBytes();
    assert.deepEqual((await send(photo)).json, { added: 1, existing: 0 });
    assert.deepEqual((await send(photo, { header: key })).json, { added: 0, existing: 1 });
    const [status] = (await call('GET', '/api/phone-backup/keys', token)).json;
    assert.equal(status.received, 1);
    assert.ok(status.lastUsedAt);
  });

  it('knows a file by its contents when its name says nothing', async () => {
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), uniqueBytes()]);
    assert.equal((await send(heic, { filename: 'IMG_7', contentType: 'application/octet-stream' })).json.added, 1);
    const found = (await library()).find((asset) => asset.originalFilename === 'IMG_7.heic');
    assert.equal(found?.mimeType, 'image/heic');
    const text = await send(Buffer.from('just some words, no photo'), { filename: 'notes', contentType: 'text/plain' });
    assert.equal(text.status, 400);
  });

  it('leaves what was deleted in the trash', async () => {
    const photo = uniqueBytes();
    await send(photo, { filename: 'gone.jpg' });
    const { id } = (await library()).find((asset) => asset.originalFilename === 'gone.jpg')!;
    const { statusCode } = await h.app.inject({
      method: 'POST', url: '/api/assets/delete', headers: bearer(token), payload: { ids: [id] },
    });
    assert.ok(statusCode < 300);
    assert.deepEqual((await send(photo, { filename: 'gone.jpg' })).json, { added: 0, existing: 1 });
    assert.equal((await library()).some((asset) => asset.id === id), false);
  });

  it('can do nothing else with the key', async () => {
    for (const url of ['/api/assets', '/api/auth/me', '/api/phone-backup/keys', '/api/albums']) {
      assert.equal((await call('GET', url, key)).status, 401, url);
    }
    // And a session is no key.
    assert.equal((await send(uniqueBytes(), { header: `Bearer ${token}` })).status, 401);
  });

  it('ends with the key, or a new password', async () => {
    assert.equal((await call('DELETE', `/api/phone-backup/keys/${keyId}`, other)).status, 204);
    assert.equal((await send(uniqueBytes())).status, 200);
    await call('DELETE', `/api/phone-backup/keys/${keyId}`, token);
    assert.equal((await send(uniqueBytes())).status, 401);

    ({ key } = (await call('POST', '/api/phone-backup/keys', token, { name: 'iPhone', password: PASSWORD })).json);
    assert.equal((await send(uniqueBytes())).status, 200);
    await call('PATCH', '/api/auth/me', token, { password: 'another-password', currentPassword: PASSWORD });
    assert.equal((await send(uniqueBytes())).status, 401);
  });
});
