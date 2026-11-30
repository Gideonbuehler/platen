import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  atPinchLimit,
  clampColumns,
  PINCH_STEP_IN,
  PINCH_STEP_OUT,
  pinchStep,
  tileSizeFor,
  wantsPreview,
} from './gridColumns';

describe('grid columns', () => {
  it('fills a row exactly', () => {
    const width = 393;
    for (const columns of [2, 3, 4, 5, 6]) {
      const tile = tileSizeFor(width, columns, 2);
      assert.ok(Math.abs(tile * columns + 2 * (columns - 1) - width) < 1e-9);
    }
  });

  it('pinching out steps to fewer, bigger photos, one at a time', () => {
    assert.equal(pinchStep(3, 1.4), 2);
    assert.equal(pinchStep(5, 2), 4, 'a big spread still moves one step per layout');
    assert.equal(pinchStep(2, 3), 2, 'never fewer than the smallest choice');
  });

  it('pinching in steps to more', () => {
    assert.equal(pinchStep(3, 0.7), 4);
    assert.equal(pinchStep(6, 0.3), 6, 'never more than the largest choice');
  });

  it('ignores a pinch too small to mean anything', () => {
    assert.equal(pinchStep(3, 1.1), 3);
    assert.equal(pinchStep(3, 0.9), 3);
  });

  it('does not bounce straight back after a step', () => {
    // Right after stepping, the fingers ask for the size they did just before,
    // measured against the new layout's tiles. That must not step back.
    const width = 393;
    for (const columns of [3, 4, 5, 6]) {
      const fewer = columns - 1;
      const after = (PINCH_STEP_OUT * tileSizeFor(width, columns, 2)) / tileSizeFor(width, fewer, 2);
      assert.equal(pinchStep(fewer, after), fewer, `${columns} → ${fewer}`);
    }
    for (const columns of [2, 3, 4, 5]) {
      const more = columns + 1;
      const after = (PINCH_STEP_IN * tileSizeFor(width, columns, 2)) / tileSizeFor(width, more, 2);
      assert.equal(pinchStep(more, after), more, `${columns} → ${more}`);
    }
  });

  it('knows when a pinch has run out of sizes', () => {
    assert.equal(atPinchLimit(2, 1.2), true);
    assert.equal(atPinchLimit(2, 0.8), false);
    assert.equal(atPinchLimit(6, 0.8), true);
    assert.equal(atPinchLimit(4, 1.2), false);
  });

  it('snaps stored values to a real choice', () => {
    assert.equal(clampColumns(9), 6);
    assert.equal(clampColumns(1), 2);
    assert.equal(clampColumns(Number.NaN), 3);
  });

  it('loads previews only for tiles the thumbnail cannot fill', () => {
    assert.equal(wantsPreview(tileSizeFor(393, 3, 2), 3), false);
    assert.equal(wantsPreview(tileSizeFor(393, 2, 2), 3), true);
  });
});
