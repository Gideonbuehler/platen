import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { mediaQueryUrl, mediaSource } from './mediaSource';

const auth = { base: 'http://tower.local:2283', token: 'tok/en+1' };

describe('mediaSource', () => {
  it('sends the token as a header, not in the address', () => {
    const source = mediaSource(auth, '/assets/a1/thumbnail', '2026-01-01T00:00:00.000Z');
    assert.equal(source?.uri, 'http://tower.local:2283/api/assets/a1/thumbnail?v=2026-01-01T00%3A00%3A00.000Z');
    assert.deepEqual(source?.headers, { Authorization: 'Bearer tok/en+1' });
    assert.ok(!source?.uri?.includes('token'));
  });

  it('keeps the same cache key when the token changes', () => {
    const before = mediaSource(auth, '/assets/a1/thumbnail', 'v1');
    const after = mediaSource({ ...auth, token: 'fresh' }, '/assets/a1/thumbnail', 'v1');
    assert.equal(before?.cacheKey, after?.cacheKey);
    assert.notEqual(before?.cacheKey, mediaSource(auth, '/assets/a1/thumbnail', 'v2')?.cacheKey);
    assert.notEqual(before?.cacheKey, mediaSource(auth, '/assets/a1/preview', 'v1')?.cacheKey);
  });

  it('waits for a sign-in', () => {
    assert.equal(mediaSource(null, '/assets/a1/thumbnail'), undefined);
    assert.equal(mediaQueryUrl(null, '/assets/a1/original'), null);
  });

  it('encodes the token for the video player', () => {
    assert.equal(
      mediaQueryUrl(auth, '/assets/a1/original'),
      'http://tower.local:2283/api/assets/a1/original?token=tok%2Fen%2B1',
    );
  });
});
