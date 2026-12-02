import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { chunk, planFolderSync } from './folderAlbumPlan';

describe('planFolderSync', () => {
  it('adds what Platen has, uploads what it lacks, and leaves out what an earlier run did', () => {
    const plan = planFolderSync(
      ['a', 'b', 'c', 'd'],
      { a: 'srv-a', c: 'srv-c', d: 'srv-d' },
      new Set(['d']),
    );
    assert.deepEqual(plan.fresh, ['a', 'b', 'c']);
    assert.deepEqual(plan.toUpload, ['b']);
    assert.deepEqual(plan.toAdd, [
      { phoneId: 'a', serverId: 'srv-a' },
      { phoneId: 'c', serverId: 'srv-c' },
    ]);
  });

  it('has nothing to do once everything is in the album', () => {
    const plan = planFolderSync(['a', 'b'], { a: 'x', b: 'y' }, new Set(['a', 'b']));
    assert.deepEqual(plan, { fresh: [], toUpload: [], toAdd: [] });
  });

  it('does not bring back a photo that was taken out of the album', () => {
    // 'a' was added once (so it is in `synced`), then taken out of the album.
    const plan = planFolderSync(['a'], { a: 'x' }, new Set(['a']));
    assert.deepEqual(plan.toAdd, []);
  });
});

describe('chunk', () => {
  it('splits a list into pieces of at most that size', () => {
    assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.deepEqual(chunk([], 3), []);
  });
});
