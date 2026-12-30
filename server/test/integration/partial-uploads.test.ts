import { strict as assert } from 'node:assert';
import { createHash, randomBytes } from 'node:crypto';
import { readdir, utimes, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { bearer, registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

let h: Harness;
let token: string;
let refreshToken: string;

before(async () => {
  h = await setup();
  ({ accessToken: token, refreshToken } = await registerFirstUser(h.app));
});
after(async () => h.close());

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const post = (url: string, payload: object = {}) =>
  h.app.inject({ method: 'POST', url, headers: bearer(token), payload });
const begin = async (bytes: Buffer, over: object = {}) =>
  post('/api/assets/uploads', {
    checksum: sha(bytes),
    size: bytes.length,
    filename: 'big.mp4',
    mimeType: 'video/mp4',
    takenAt: '2024-05-06T07:08:09Z',
    ...over,
  });
const put = (id: string, offset: number, bytes: Buffer) =>
  h.app.inject({
    method: 'PUT',
    url: `/api/assets/uploads/${id}?offset=${offset}`,
    headers: { ...bearer(token), 'content-type': 'application/octet-stream' },
    payload: bytes,
  });
const partials = async () => {
  const { config } = await import('../../src/config.js');
  return { dir: config.UPLOAD_TMP_PATH, files: (await readdir(config.UPLOAD_TMP_PATH)).filter((f) => f.startsWith('partial-')) };
};

describe('uploads in pieces', () => {
  it('carries on where it stopped, and stores the file whole', async () => {
    const bytes = randomBytes(300_000);
    const { id, received } = (await begin(bytes)).json();
    assert.equal(received, 0);
    assert.equal((await put(id, 0, bytes.subarray(0, 100_000))).json().received, 100_000);

    // The page was reloaded: beginning again finds the same upload.
    const again = (await begin(bytes)).json();
    assert.deepEqual([again.id, again.received], [id, 100_000]);
    assert.equal((await put(id, 50_000, bytes.subarray(50_000))).statusCode, 409);
    assert.equal((await post(`/api/assets/uploads/${id}/complete`)).statusCode, 409);
    assert.equal((await put(id, 100_000, bytes.subarray(100_000))).json().received, 300_000);

    const done = await post(`/api/assets/uploads/${id}/complete`);
    assert.equal(done.statusCode, 201, done.body);
    const { asset, duplicate } = done.json();
    assert.equal(duplicate, false);
    assert.equal(asset.takenAt, '2024-05-06T07:08:09.000Z');
    const original = await h.app.inject({ url: `/api/assets/${asset.id}/original`, headers: bearer(token) });
    assert.ok(original.rawPayload.equals(bytes));
    assert.deepEqual((await partials()).files, []);

    // If that answer got lost, the sender begins again and is told it is there.
    assert.equal((await begin(bytes)).json().result.asset.id, asset.id);
  });

  it('keeps what arrived before the connection was cut', async () => {
    await h.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = h.app.server.address() as AddressInfo;
    const bytes = randomBytes(2_000_000);
    const { id } = (await begin(bytes)).json();
    await new Promise<void>((resolve) => {
      const request = httpRequest({
        port,
        method: 'PUT',
        path: `/api/assets/uploads/${id}?offset=0`,
        headers: { ...bearer(token), 'content-type': 'application/octet-stream', 'content-length': bytes.length },
      });
      request.on('error', () => resolve());
      request.write(bytes.subarray(0, 700_000), () => setTimeout(() => request.destroy(), 200));
    });
    const { received } = (await begin(bytes)).json();
    assert.ok(received > 0 && received <= 700_000, String(received));
    await put(id, received, bytes.subarray(received));
    assert.equal((await post(`/api/assets/uploads/${id}/complete`)).statusCode, 201);
  });

  it('lets a new request take over from one left hanging', async () => {
    const { port } = h.app.server.address() as AddressInfo;
    const bytes = randomBytes(400_000);
    const { id } = (await begin(bytes)).json();
    const hanging = httpRequest({
      port,
      method: 'PUT',
      path: `/api/assets/uploads/${id}?offset=0`,
      headers: { ...bearer(token), 'content-type': 'application/octet-stream', 'content-length': bytes.length },
    });
    hanging.on('error', () => {});
    hanging.write(bytes.subarray(0, 100_000));
    await new Promise((resolve) => setTimeout(resolve, 200));

    // Its offset is out of date by the time it takes over, so it is told the right one.
    const first = await put(id, 0, bytes);
    assert.equal(first.statusCode, 409);
    const { received } = (await begin(bytes)).json();
    assert.equal((await put(id, received, bytes.subarray(received))).json().received, bytes.length);
    assert.equal((await post(`/api/assets/uploads/${id}/complete`)).statusCode, 201);
    hanging.destroy();
  });

  it('refuses a file that does not match, one too long, and other people', async () => {
    const bytes = randomBytes(1000);
    const { id } = (await begin(bytes)).json();
    assert.equal((await put(id, 0, randomBytes(1001))).statusCode, 400);
    const { received } = (await begin(bytes)).json();
    await put(id, received, randomBytes(1000 - received));
    assert.equal((await post(`/api/assets/uploads/${id}/complete`)).statusCode, 422);
    assert.equal((await put(id, 0, bytes)).statusCode, 404);

    assert.equal((await begin(randomBytes(10), { filename: 'virus.exe', mimeType: '' })).statusCode >= 400, true);
    assert.equal((await h.app.inject({ method: 'PUT', url: `/api/assets/uploads/${id}?offset=0` })).statusCode, 401);
  });

  it('clears out uploads nobody came back for', async () => {
    const { sweepPartials } = await import('../../src/services/partial-uploads.js');
    const [old, fresh] = [randomBytes(500), randomBytes(600)];
    const oldId = (await begin(old)).json().id;
    const freshId = (await begin(fresh)).json().id;
    await put(oldId, 0, old.subarray(0, 100));
    await put(freshId, 0, fresh.subarray(0, 100));
    await h.sql`UPDATE partial_uploads SET updated_at = now() - interval '8 days' WHERE id = ${oldId}`;
    const { dir } = await partials();
    await writeFile(join(dir, 'partial-orphan'), 'x');
    await utimes(join(dir, 'partial-orphan'), 0, 0);
    await sweepPartials();
    assert.deepEqual((await partials()).files, [`partial-${freshId}`]);
  });
});

describe('what other devices are uploading', () => {
  it('shows each device the others, and nobody else', async () => {
    const say = (deviceId: string, over: object = {}) =>
      h.app.inject({
        method: 'PUT',
        url: `/api/uploads/${deviceId}`,
        headers: bearer(token),
        payload: {
          deviceName: deviceId,
          kind: 'web',
          state: 'uploading',
          startedAt: new Date().toISOString(),
          total: 9,
          done: 4,
          failed: 0,
          album: null,
          current: { name: 'a.jpg', progress: 0.25 },
          ...over,
        },
      });
    assert.deepEqual((await say('phone')).json(), []);
    const seen = (await say('laptop')).json();
    assert.deepEqual(seen.map((one: { deviceId: string; done: number }) => [one.deviceId, one.done]), [['phone', 4]]);
    assert.equal((await say('phone', { done: -1 })).statusCode, 400);
    await h.app.inject({ method: 'DELETE', url: '/api/uploads/phone', headers: bearer(token) });
    const left = (await h.app.inject({ url: '/api/uploads', headers: bearer(token) })).json();
    assert.deepEqual(left.map((one: { deviceId: string }) => one.deviceId), ['laptop']);
    assert.equal((await h.app.inject({ url: '/api/uploads' })).statusCode, 401);
  });
});

describe('a session for the desktop app', () => {
  it('needs the refresh token, and lives apart from the one that made it', async () => {
    assert.equal((await post('/api/auth/device', { refreshToken: 'nope', deviceName: 'PC' })).statusCode, 401);
    const made = (await post('/api/auth/device', { refreshToken, deviceName: 'PC' })).json();
    const renew = (value: string) => post('/api/auth/refresh', { refreshToken: value });
    assert.equal((await renew(made.refreshToken)).statusCode, 200);
    assert.equal((await renew(refreshToken)).statusCode, 200);
  });
});

it('still takes a small file in one go', async () => {
  const result = await upload(h.app, token, uniqueBytes(), 'small.jpg');
  assert.equal(result.duplicate, false);
});
