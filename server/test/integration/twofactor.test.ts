import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { bearer, createUser, registerFirstUser, setup, type Harness } from '../helpers.js';
import { codeAt, timeStep } from '../../src/lib/totp.js';

let h: Harness;
let adminToken: string;

before(async () => {
  h = await setup();
  adminToken = (await registerFirstUser(h.app)).accessToken;
});

after(async () => {
  await h.close();
});

/**
 * Sign-in is limited to 10 attempts a minute per address, and these tests
 * make more than that between them (the helpers sign in too). Each test signs
 * in from its own address, the way separate devices would, so the limit stays
 * as it is in production.
 */
const login = (email: string, code: string | undefined, from: string) =>
  h.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    remoteAddress: from,
    payload: { email, password: 'correct-horse', ...(code ? { code } : {}) },
  });

describe('two-step sign-in', () => {
  it('is set up with a confirmed code, then required at sign-in, once per code', async () => {
    const member = await createUser(h.app, adminToken, 'twofactor@example.com');
    const token = member.accessToken;

    const wrongPassword = await h.app.inject({
      method: 'POST',
      url: '/api/auth/2fa/setup',
      headers: bearer(token),
      payload: { password: 'not-my-password' },
    });
    assert.equal(wrongPassword.statusCode, 401);

    const started = await h.app.inject({
      method: 'POST',
      url: '/api/auth/2fa/setup',
      headers: bearer(token),
      payload: { password: 'correct-horse' },
    });
    assert.equal(started.statusCode, 200, started.body);
    const { secret, otpauthUrl, qrSvg } = started.json();
    assert.match(otpauthUrl, /^otpauth:\/\/totp\//);
    assert.match(qrSvg, /<svg/);

    // Not in force until confirmed.
    assert.equal((await login('twofactor@example.com', undefined, '10.0.0.1')).statusCode, 200);

    const bad = await h.app.inject({
      method: 'POST',
      url: '/api/auth/2fa/enable',
      headers: bearer(token),
      payload: { code: '000000' === codeAt(secret, timeStep()) ? '111111' : '000000' },
    });
    assert.equal(bad.statusCode, 401);

    // One step, fixed up front, so a 30-second boundary mid-test cannot change
    // which code counts as already used.
    const used = timeStep();
    const enabled = await h.app.inject({
      method: 'POST',
      url: '/api/auth/2fa/enable',
      headers: bearer(token),
      payload: { code: codeAt(secret, used) },
    });
    assert.equal(enabled.statusCode, 200, enabled.body);
    const { recoveryCodes } = enabled.json() as { recoveryCodes: string[] };
    assert.equal(recoveryCodes.length, 10);

    // The password alone is no longer enough.
    const noCode = await login('twofactor@example.com', undefined, '10.0.0.1');
    assert.equal(noCode.statusCode, 401);
    assert.equal(noCode.json().error, 'two_factor_required');

    // The code used to enable is spent; the next step's code works, once.
    assert.equal((await login('twofactor@example.com', codeAt(secret, used), '10.0.0.1')).statusCode, 401);
    const next = codeAt(secret, used + 1);
    const signedIn = await login('twofactor@example.com', next, '10.0.0.1');
    assert.equal(signedIn.statusCode, 200, signedIn.body);
    assert.equal(signedIn.json().user.twoFactorEnabled, true);
    assert.equal((await login('twofactor@example.com', next, '10.0.0.1')).statusCode, 401, 'a code was replayed');

    // A recovery code works once, with or without its dash, in any case.
    const recovery = recoveryCodes[0]!;
    assert.equal((await login('twofactor@example.com', recovery.toUpperCase().replace('-', ''), '10.0.0.1')).statusCode, 200);
    assert.equal((await login('twofactor@example.com', recovery, '10.0.0.1')).statusCode, 401, 'a recovery code was reused');

    const status = await h.app.inject({ method: 'GET', url: '/api/auth/2fa', headers: bearer(token) });
    assert.deepEqual(status.json(), { enabled: true, recoveryCodesLeft: 9 });
  });

  it('can be reset by an admin for someone locked out', async () => {
    const member = await createUser(h.app, adminToken, 'lockedout@example.com');
    await h.app.inject({
      method: 'POST',
      url: '/api/auth/2fa/setup',
      headers: bearer(member.accessToken),
      payload: { password: 'correct-horse' },
    });
    const [row] = await h.sql<{ totp_secret: string }[]>`SELECT totp_secret FROM users WHERE id = ${member.user.id}`;
    await h.app.inject({
      method: 'POST',
      url: '/api/auth/2fa/enable',
      headers: bearer(member.accessToken),
      payload: { code: codeAt(row!.totp_secret, timeStep()) },
    });
    assert.equal((await login('lockedout@example.com', undefined, '10.0.0.2')).statusCode, 401);

    const reset = await h.app.inject({
      method: 'PATCH',
      url: `/api/server/users/${member.user.id}`,
      headers: bearer(adminToken),
      payload: { disableTwoFactor: true },
    });
    assert.equal(reset.statusCode, 200, reset.body);
    assert.equal(reset.json().twoFactorEnabled, false);
    assert.equal((await login('lockedout@example.com', undefined, '10.0.0.2')).statusCode, 200);
  });
});
