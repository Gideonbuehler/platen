import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import type { ServerSettingsResponse } from '@platen/shared';
import { bearer, createUser, registerFirstUser, setup, type Harness } from '../helpers.js';

let h: Harness;
let adminToken: string;

before(async () => {
  h = await setup();
  adminToken = (await registerFirstUser(h.app)).accessToken;
});

after(async () => {
  await h.close();
});

const patch = (values: Record<string, unknown>, token = adminToken) =>
  h.app.inject({
    method: 'PATCH',
    url: '/api/server/settings',
    headers: bearer(token),
    payload: { values },
  });

const list = async (): Promise<ServerSettingsResponse> => {
  const response = await h.app.inject({
    method: 'GET',
    url: '/api/server/settings',
    headers: bearer(adminToken),
  });
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
};

const setting = (body: ServerSettingsResponse, key: string) => {
  const found = body.settings.find((s) => s.key === key);
  assert.ok(found, `${key} missing from the settings list`);
  return found;
};

describe('server settings', () => {
  it('are admin-only', async () => {
    const member = await createUser(h.app, adminToken, 'member@example.com');
    const read = await h.app.inject({
      method: 'GET',
      url: '/api/server/settings',
      headers: bearer(member.accessToken),
    });
    assert.equal(read.statusCode, 403);
    assert.equal((await patch({ ALLOW_REGISTRATION: true }, member.accessToken)).statusCode, 403);
  });

  it('never send secrets back', async () => {
    const body = await list();
    const text = JSON.stringify(body);
    assert.ok(!text.includes('integration-test-secret'), 'JWT secret leaked');
    assert.ok(!body.settings.some((s) => s.key === 'DATABASE_URL' || s.key === 'JWT_SECRET'));
  });

  it('apply live, persist, and reset to the container value', async () => {
    const saved = await patch({ ALLOW_REGISTRATION: true, JOB_CONCURRENCY: 5 });
    assert.equal(saved.statusCode, 200, saved.body);
    const body: ServerSettingsResponse = saved.json();
    assert.equal(setting(body, 'ALLOW_REGISTRATION').value, true);
    assert.equal(setting(body, 'ALLOW_REGISTRATION').overridden, true);

    const info = await h.app.inject({ method: 'GET', url: '/api/server/info' });
    assert.equal(info.json().allowRegistration, true, 'change was not live');

    const rows = await h.sql<{ key: string; value: string }[]>`
      SELECT key, value FROM server_settings ORDER BY key
    `;
    assert.deepEqual(
      rows.map((r) => [r.key, r.value]),
      [
        ['ALLOW_REGISTRATION', 'true'],
        ['JOB_CONCURRENCY', '5'],
      ],
    );

    const reset = await patch({ ALLOW_REGISTRATION: null, JOB_CONCURRENCY: null });
    assert.equal(reset.statusCode, 200, reset.body);
    assert.equal(setting(reset.json(), 'ALLOW_REGISTRATION').value, false);
    const left = await h.sql`SELECT 1 FROM server_settings`;
    assert.equal(left.length, 0);
  });

  it('do not pin a value that matches the container', async () => {
    const response = await patch({ TRASH_RETENTION_DAYS: 30 });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(setting(response.json(), 'TRASH_RETENTION_DAYS').overridden, false);
  });

  it('reject the whole batch when one value is invalid', async () => {
    const response = await patch({ ALLOW_REGISTRATION: true, JOB_CONCURRENCY: 99 });
    assert.equal(response.statusCode, 400);
    assert.equal(setting(await list(), 'ALLOW_REGISTRATION').value, false, 'half a batch was saved');
  });

  it('reject wrong types and settings the UI cannot change', async () => {
    assert.equal((await patch({ ENABLE_ML: 'yes' })).statusCode, 400);
    assert.equal((await patch({ JWT_SECRET: 'x'.repeat(40) })).statusCode, 400);
    assert.equal((await patch({ PUBLIC_URL: 'not a url' })).statusCode, 400);
    assert.equal((await patch({ REDIS_URL: 'http://cache:6379' })).statusCode, 400);
  });

  it('hold restart-only settings until the next boot', async () => {
    const { config } = await import('../../src/config.js');
    const before = config.TRUST_PROXY;

    const response = await patch({ TRUST_PROXY: 'loopback' });
    assert.equal(response.statusCode, 200, response.body);
    const trust = setting(response.json(), 'TRUST_PROXY');
    assert.equal(trust.value, 'loopback');
    assert.equal(trust.pendingRestart, true);
    assert.equal(config.TRUST_PROXY, before, 'restart-only setting changed the running server');

    // What the next boot does.
    const { loadStoredSettings } = await import('../../src/services/settings.js');
    await loadStoredSettings(() => {});
    assert.equal(config.TRUST_PROXY, 'loopback');
    assert.equal(setting(await list(), 'TRUST_PROXY').pendingRestart, false);

    await patch({ TRUST_PROXY: null });
    (config as { TRUST_PROXY: string }).TRUST_PROXY = before;
  });

  it('skip a saved value that no longer validates instead of failing to boot', async () => {
    await h.sql`INSERT INTO server_settings (key, value) VALUES ('JOB_CONCURRENCY', '500')`;
    const messages: string[] = [];
    const { loadStoredSettings } = await import('../../src/services/settings.js');
    await loadStoredSettings((m) => messages.push(m));

    const { config } = await import('../../src/config.js');
    assert.equal(config.JOB_CONCURRENCY, 3);
    assert.ok(messages.some((m) => m.includes('JOB_CONCURRENCY')), 'bad value was not reported');
    await h.sql`DELETE FROM server_settings`;
  });
});

describe('the public address', () => {
  it('is told to apps, so share links work away from home', async () => {
    assert.equal((await patch({ PUBLIC_URL: 'https://photos.example.com' })).statusCode, 200);
    const info = await h.app.inject({ method: 'GET', url: '/api/server/info' });
    assert.equal(info.json().publicUrl, 'https://photos.example.com');
    await patch({ PUBLIC_URL: null });
  });
});
