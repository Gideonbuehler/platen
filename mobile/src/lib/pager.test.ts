import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { PAGER_HELD_MS, pagerCheck, settlePage } from './pager';

describe('viewer pages', () => {
  it('finds the nearest page and whether the strip rests on it', () => {
    assert.deepEqual(settlePage(840, 420, 5), { index: 2, aligned: true });
    assert.deepEqual(settlePage(840.4, 420, 5), { index: 2, aligned: true }, 'rounding in the native offset');
    assert.deepEqual(settlePage(1000, 420, 5), { index: 2, aligned: false }, 'stuck part way to the next');
    assert.deepEqual(settlePage(1100, 420, 5), { index: 3, aligned: false });
  });

  it('stays within the photos there are', () => {
    assert.deepEqual(settlePage(-50, 420, 5), { index: 0, aligned: false });
    assert.deepEqual(settlePage(9_999, 420, 5), { index: 4, aligned: false });
    assert.deepEqual(settlePage(300, 420, 0), { index: 0, aligned: true });
  });

  it('leaves a resting finger alone, but not forever', () => {
    assert.equal(pagerCheck(false, 400), 'align');
    assert.equal(pagerCheck(true, 400), 'wait');
    assert.equal(pagerCheck(true, PAGER_HELD_MS), 'align', 'the lift was never heard');
  });
});
