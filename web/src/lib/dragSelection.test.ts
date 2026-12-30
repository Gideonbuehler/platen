import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { photosInBox } from './dragSelection';

const tile = (id: string, left: number, top: number) => ({ asset: { id }, left, top, width: 100, height: 100 });
const layout = {
  sections: [
    { headerTop: 0, tiles: [tile('a', 0, 50), tile('b', 110, 50), tile('c', 0, 160)] },
    { headerTop: 270, tiles: [tile('d', 0, 320)] },
  ],
} as unknown as Parameters<typeof photosInBox>[0];

describe('dragging a box over photos', () => {
  it('takes every photo it touches, over days, and none beside it', () => {
    assert.deepEqual(photosInBox(layout, { left: 20, top: 60, right: 40, bottom: 70 }), ['a']);
    assert.deepEqual(photosInBox(layout, { left: 90, top: 60, right: 120, bottom: 70 }), ['a', 'b']);
    assert.deepEqual(photosInBox(layout, { left: 20, top: 200, right: 40, bottom: 330 }), ['c', 'd']);
    assert.deepEqual(photosInBox(layout, { left: 101, top: 60, right: 109, bottom: 70 }), []);
  });
});
