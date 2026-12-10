import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { thumbhashSource } from './thumbhash';

describe('thumbhashSource', () => {
  const hash = '1QcSHQRnh493V4dIh4eXh1h4kJUI';

  it('hands expo-image the hash of a photo drawn from the server', () => {
    assert.deepEqual(thumbhashSource(hash), { thumbhash: hash });
    assert.deepEqual(thumbhashSource(hash, false), { thumbhash: hash });
  });

  it('gives none for a photo drawn from the phone, which loads at once', () => {
    assert.equal(thumbhashSource(hash, true), undefined);
  });

  it('gives none when the server has not made one', () => {
    assert.equal(thumbhashSource(null), undefined);
    assert.equal(thumbhashSource(undefined), undefined);
    assert.equal(thumbhashSource(''), undefined);
  });
});
