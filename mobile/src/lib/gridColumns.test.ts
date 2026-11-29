import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { clampColumns, columnsAfterPinch, tileSizeFor, wantsPreview } from './gridColumns';

describe('grid columns', () => {
  it('fills a row exactly', () => {
    const width = 393;
    for (const columns of [2, 3, 4, 5, 6]) {
      const tile = tileSizeFor(width, columns, 2);
      assert.ok(Math.abs(tile * columns + 2 * (columns - 1) - width) < 1e-9);
    }
  });

  it('pinching out shows fewer, bigger photos', () => {
    assert.equal(columnsAfterPinch(3, 1.4), 2);
    assert.equal(columnsAfterPinch(5, 2), 3);
    assert.equal(columnsAfterPinch(2, 3), 2, 'never fewer than the smallest choice');
  });

  it('pinching in shows more', () => {
    assert.equal(columnsAfterPinch(3, 0.7), 4);
    assert.equal(columnsAfterPinch(3, 0.5), 5);
    assert.equal(columnsAfterPinch(6, 0.3), 6, 'never more than the largest choice');
  });

  it('ignores a pinch too small to mean anything', () => {
    assert.equal(columnsAfterPinch(3, 1.1), 3);
    assert.equal(columnsAfterPinch(3, 0.9), 3);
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
