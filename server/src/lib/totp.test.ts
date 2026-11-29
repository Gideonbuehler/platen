import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { base32Decode, base32Encode, codeAt, generateSecret, otpauthUrl, timeStep, verifyCode } from './totp.js';

// RFC 6238 Appendix B, SHA-1: the 20-byte ASCII secret "12345678901234567890".
const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');
const RFC_VECTORS: [number, string][] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

describe('totp', () => {
  it('matches the RFC 6238 test vectors', () => {
    for (const [seconds, expected] of RFC_VECTORS) {
      assert.equal(codeAt(RFC_SECRET, Math.floor(seconds / 30), 8), expected, `at ${seconds}s`);
    }
  });

  it('round-trips base32', () => {
    assert.equal(base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI');
    assert.deepEqual(base32Decode('mzxw 6ytb-oi'), Buffer.from('foobar'));
    const secret = generateSecret();
    assert.equal(secret.length, 32);
    assert.equal(base32Encode(base32Decode(secret)), secret);
  });

  it('accepts the current code and one step of drift, once', () => {
    const secret = generateSecret();
    const now = 1_800_000_000_000;
    const step = timeStep(now);
    assert.equal(verifyCode(secret, codeAt(secret, step), null, now), step);
    assert.equal(verifyCode(secret, codeAt(secret, step - 1), null, now), step - 1);
    assert.equal(verifyCode(secret, codeAt(secret, step - 2), null, now), null, 'too old');
    assert.equal(verifyCode(secret, codeAt(secret, step), step, now), null, 'already used');
    assert.equal(verifyCode(secret, 'abcdef', null, now), null);
    assert.equal(verifyCode(secret, `${codeAt(secret, step).slice(0, 3)} ${codeAt(secret, step).slice(3)}`, null, now), step);
  });

  it('builds an otpauth URL authenticator apps understand', () => {
    const url = otpauthUrl('JBSWY3DPEHPK3PXP', 'me@example.com');
    assert.match(url, /^otpauth:\/\/totp\/Platen%3Ame%40example\.com\?/);
    assert.match(url, /secret=JBSWY3DPEHPK3PXP/);
    assert.match(url, /issuer=Platen/);
  });
});
