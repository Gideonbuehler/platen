import { strict as assert } from 'node:assert';
import { afterEach, describe, it } from 'node:test';
import { mediaQueryUrl, mediaSource } from './mediaSource';
import { imageCache, isUnlocked, relock, relockAll, unlock, unlockHeaders, unlockQuery } from './unlocks';

const auth = { base: 'http://tower.local:2283', token: 'tok' };

describe('unlocks', () => {
  afterEach(relockAll);

  it('sends nothing, and caches images as usual, while everything is locked', () => {
    assert.deepEqual(unlockHeaders(), {});
    assert.equal(unlockQuery(), '');
    assert.equal(imageCache(), 'memory-disk');
  });

  it('goes with images and videos once opened, and stops when locked again', () => {
    unlock('a1', { token: 'one', expiresIn: 3600 });
    unlock('secure', { token: 'two', expiresIn: 3600 });
    assert.equal(mediaSource(auth, '/assets/x/thumbnail')?.headers?.['X-Platen-Unlock'], 'one,two');
    assert.ok(mediaQueryUrl(auth, '/assets/x/original')?.endsWith('&unlock=one%2Ctwo'));
    assert.ok(!mediaSource(auth, '/assets/x/thumbnail')?.uri?.includes('one'));
    assert.equal(imageCache(), 'memory');

    relock('a1');
    assert.equal(isUnlocked('a1'), false);
    assert.deepEqual(unlockHeaders(), { 'X-Platen-Unlock': 'two' });
  });

  it('counts as locked once its time is up', () => {
    unlock('a1', { token: 'one', expiresIn: -1 });
    assert.equal(isUnlocked('a1'), false);
  });
});
