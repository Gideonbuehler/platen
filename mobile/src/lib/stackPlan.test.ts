import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { applyStacks, expandStacks } from './stackPlan';

const list = (...ids: string[]) => ids.map((id) => ({ id }));
const ids = (items: { id: string }[]) => items.map((item) => item.id);

describe('applyStacks', () => {
  it('shows each stack as its cover, where the cover is in the list', () => {
    const stacked = applyStacks(list('a', 'b', 'c', 'd', 'e'), [{ cover: 'c', ids: ['c', 'b', 'd'] }]);
    assert.deepEqual(ids(stacked.shown), ['a', 'c', 'e']);
    assert.equal(stacked.countOf.get('c'), 3);
    assert.equal(stacked.coverOf.get('b'), 'c');
    assert.deepEqual(ids(stacked.behind.get('c')!), ['b', 'd']);
  });

  it('puts the next photo on top when the cover is gone', () => {
    const stacked = applyStacks(list('a', 'b', 'd'), [{ cover: 'c', ids: ['c', 'b', 'd'] }]);
    assert.deepEqual(ids(stacked.shown), ['a', 'b']);
    assert.equal(stacked.countOf.get('b'), 2);
  });

  it('is no stack with only one photo of it left', () => {
    const stacked = applyStacks(list('a', 'b'), [{ cover: 'c', ids: ['c', 'b'] }]);
    assert.deepEqual(ids(stacked.shown), ['a', 'b']);
    assert.equal(stacked.countOf.size, 0);
  });

  it('leaves the list as it is with no stacks', () => {
    assert.deepEqual(ids(applyStacks(list('a', 'b'), null).shown), ['a', 'b']);
  });
});

describe('expandStacks', () => {
  it('pages through a stack right after its cover', () => {
    const stacked = applyStacks(list('a', 'b', 'c', 'd', 'e'), [{ cover: 'c', ids: ['c', 'b', 'd'] }]);
    assert.deepEqual(ids(expandStacks(stacked.shown, stacked.behind)), ['a', 'c', 'b', 'd', 'e']);
  });
});
