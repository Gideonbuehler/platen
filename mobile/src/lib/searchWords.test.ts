import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { ignoredNotice, localDay, searchIdeas, stillTyped } from './searchWords';

describe('search words', () => {
  it('say which day it is here', () => {
    assert.equal(localDay(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  });

  it('are forgotten once no longer typed', () => {
    const literal = ['Rose', 'last summer'];
    assert.equal(stillTyped(literal, 'a red rose last summer'), literal);
    assert.deepEqual(stillTyped(literal, 'a red rose'), ['Rose']);
    assert.deepEqual(stillTyped(literal, ''), []);
  });

  it('are suggested with the people there are most photos of', () => {
    const people = [
      { name: 'Anna', assetCount: 5 },
      { name: null, assetCount: 90 },
      { name: 'Sam Smith', assetCount: 40 },
      { name: 'Sam Jones', assetCount: 30 },
    ];
    const ideas = searchIdeas(people, true);
    assert.deepEqual(ideas.slice(0, 2), ['Sam at the beach last summer', 'Sam and Anna']);
    assert.ok(ideas.includes('dog on a beach'));
  });

  it('are suggested without names or descriptions when there are none', () => {
    assert.deepEqual(searchIdeas([], false), ['last weekend', 'videos from last year', 'in december']);
  });

  it('are said to have matched nothing', () => {
    assert.equal(ignoredNotice('surfing'), 'Nothing matched “surfing”, so this is everything that fits the rest.');
  });
});
