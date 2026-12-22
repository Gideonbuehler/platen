import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { assetAtPoint, dragSelection } from './gridSelection';
import type { GridRow } from './gridRows';

const order = ['a', 'b', 'c', 'd', 'e'];

describe('dragging across photos', () => {
  it('selects everything between where it began and the finger, either way', () => {
    assert.deepEqual([...dragSelection(new Set(), order, 1, 3, 'select')].sort(), ['b', 'c', 'd']);
    assert.deepEqual([...dragSelection(new Set(), order, 3, 1, 'select')].sort(), ['b', 'c', 'd']);
  });

  it('keeps what was selected before the drag, and gives back what it passed over on the way back', () => {
    const before = new Set(['e']);
    const far = dragSelection(before, order, 0, 3, 'select');
    assert.deepEqual([...far].sort(), ['a', 'b', 'c', 'd', 'e']);
    // Coming back towards the start: computed from `before`, not from `far`.
    assert.deepEqual([...dragSelection(before, order, 0, 1, 'select')].sort(), ['a', 'b', 'e']);
  });

  it('deselects when it began on a selected photo', () => {
    const next = dragSelection(new Set(order), order, 1, 2, 'deselect');
    assert.deepEqual([...next].sort(), ['a', 'd', 'e']);
  });
});

describe('the photo under the finger', () => {
  type T = { id: string };
  const rows: GridRow<T>[] = [
    { kind: 'header', key: 'h', label: 'Today', place: '' },
    { kind: 'photos', key: 'r0', label: 'Today', place: '', assets: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
    { kind: 'photos', key: 'r1', label: 'Today', place: '', assets: [{ id: 'd' }] },
  ];
  // Header 44 tall, rows 100 + 2 gap.
  const offsets = [0, 44, 146];

  it('finds the tile by row and column', () => {
    assert.equal(assetAtPoint(rows, offsets, 150, 60, 100, 2)?.id, 'b');
    assert.equal(assetAtPoint(rows, offsets, 10, 150, 100, 2)?.id, 'd');
  });

  it('takes the last photo of a short row past its end', () => {
    assert.equal(assetAtPoint(rows, offsets, 250, 150, 100, 2)?.id, 'd');
  });

  it('finds nothing over a day header', () => {
    assert.equal(assetAtPoint(rows, offsets, 10, 20, 100, 2), null);
  });
});
