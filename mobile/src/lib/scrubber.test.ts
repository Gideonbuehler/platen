import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { COASTING_MS, handleOffset, isCoasting, scrollForTouch } from './scrubber';

describe('the grid scrollbar', () => {
  it('moves its handle down the track as the grid scrolls', () => {
    // A 600-high track with a 40-high handle has 560 to travel.
    assert.equal(handleOffset(600, 40, 0, 10_000), 0);
    assert.equal(handleOffset(600, 40, 5_000, 10_000), 280);
    assert.equal(handleOffset(600, 40, 10_000, 10_000), 560);
  });

  it('stays on the track past either end, and at the top of a grid that cannot scroll', () => {
    assert.equal(handleOffset(600, 40, -50, 10_000), 0, 'pulling down to refresh');
    assert.equal(handleOffset(600, 40, 12_000, 10_000), 560, 'overscroll at the end');
    assert.equal(handleOffset(600, 40, 100, 0), 0);
  });

  it('scrolls to where the finger is, and the handle lands under it', () => {
    const scroll = scrollForTouch(300, 600, 40, 10_000);
    assert.equal(scroll, 5_000);
    // The handle's centre is then at the finger.
    assert.equal(handleOffset(600, 40, scroll, 10_000) + 20, 300);
  });

  it('takes the grid as still coasting only if it moved a moment ago', () => {
    assert.equal(isCoasting(10_000, 10_016), true, 'moved last frame: a fling is running');
    assert.equal(isCoasting(10_000, 10_000 + COASTING_MS), false, 'still for a while');
    assert.equal(isCoasting(0, 50), false, 'never moved');
  });
});
