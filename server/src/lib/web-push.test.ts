import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { importJWK, jwtVerify } from 'jose';
import { createVapidKeys, encryptPush, isPublicAddress, isPushEndpoint, postPush, publicLookup, vapidHeader } from './web-push.js';

const from64 = (text: string) => Buffer.from(text, 'base64url');

describe('encryptPush', () => {
  it('matches the example in RFC 8291', () => {
    const body = encryptPush(
      {
        p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
      'When I grow up, I want to be a watermelon',
      { privateKey: from64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), salt: from64('DGv6ra1nlYgDCS1FRnbzlw') },
    );
    assert.equal(
      body.toString('base64url'),
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });
});

describe('vapidHeader', () => {
  it('signs for the push service with the key it names', async () => {
    const keys = createVapidKeys();
    const point = from64(keys.publicKey);
    assert.equal(point.length, 65);
    const header = await vapidHeader('https://web.push.apple.com/abc/def', keys);
    const [, token, named] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
    assert.equal(named, keys.publicKey);

    const x = point.subarray(1, 33).toString('base64url');
    const y = point.subarray(33).toString('base64url');
    const { payload } = await jwtVerify(token!, await importJWK({ kty: 'EC', crv: 'P-256', x, y }, 'ES256'));
    assert.equal(payload.aud, 'https://web.push.apple.com');
    assert.match(payload.sub!, /^https:/);
    // Push services refuse anything good for more than a day.
    assert.ok(payload.exp! - Date.now() / 1000 < 24 * 60 * 60);
  });
});

describe('where a push may go', () => {
  it('takes the push services', () => {
    for (const url of [
      'https://fcm.googleapis.com/fcm/send/abc:def',
      'https://web.push.apple.com/QABC',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ]) {
      assert.equal(isPushEndpoint(url), true, url);
    }
  });

  it('refuses other schemes, ports, sign-ins, numbers and names inside the network', () => {
    for (const url of [
      'nonsense',
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'https://me:secret@fcm.googleapis.com/x',
      'https://127.0.0.1/x',
      'https://0x7f000001/x',
      'https://2130706433/x',
      'https://8.8.8.8/x',
      'https://[::1]/x',
      'https://localhost/x',
      'https://localhost./x',
      'https://postgres/x',
      'https://tower.local/x',
      'https://tower.local./x',
    ]) {
      assert.equal(isPushEndpoint(url), false, url);
    }
  });

  it('knows public addresses from the rest', () => {
    for (const address of ['8.8.8.8', '17.57.144.1', '2a00:1450:4001:80b::200a', '2620:149:208:4308::a']) {
      assert.equal(isPublicAddress(address), true, address);
    }
    for (const address of [
      '0.0.0.0', '10.1.2.3', '100.100.1.1', '127.0.0.1', '169.254.169.254', '172.17.0.1', '192.168.1.1', '224.0.0.1',
      '255.255.255.255', '::', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', 'fc00::1', 'fe80::1',
      '2002:7f00:1::', '2001:db8::1', 'not an address',
    ]) {
      assert.equal(isPublicAddress(address), false, address);
    }
  });

  it('does not connect to a name that leads inside, nor to a number', async () => {
    // `localhost` stands in for a public name that somebody pointed at one.
    const error = await new Promise((resolve) => publicLookup('localhost', { all: true }, resolve));
    assert.match(String(error), /not a public address/);
    await assert.rejects(postPush('https://127.0.0.1/x', 'vapid', Buffer.from('x')), /Not a push service/);
  });
});
