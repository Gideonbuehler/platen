import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { backupSummary, choosePhoto, relativeTime, type PhotoCandidate } from './pick';

const photo = (id: string, type: 'image' | 'video' = 'image'): PhotoCandidate => ({
  id,
  type,
  takenAt: '2021-06-04T15:00:00.000Z',
  takenAtOffset: '+02:00',
});

describe('choosePhoto', () => {
  it('prefers a memory and says how long ago', () => {
    const choice = choosePhoto(
      { memories: [{ yearsAgo: 3, assets: [photo('m')] }], favorites: [photo('f')], recent: [photo('r')] },
      0,
      'en-US',
    );
    assert.equal(choice?.assetId, 'm');
    assert.equal(choice?.title, '3 years ago today');
    assert.equal(choice?.subtitle, 'June 4, 2021');
  });

  it('says "1 year" in the singular', () => {
    const choice = choosePhoto({ memories: [{ yearsAgo: 1, assets: [photo('m')] }], favorites: [], recent: [] }, 0);
    assert.equal(choice?.title, '1 year ago today');
  });

  it('falls back to favourites, then the library', () => {
    assert.equal(choosePhoto({ memories: [], favorites: [photo('f')], recent: [photo('r')] }, 0)?.title, 'Favourite');
    assert.equal(choosePhoto({ memories: [], favorites: [], recent: [photo('r')] }, 0)?.assetId, 'r');
    assert.equal(choosePhoto({ memories: [], favorites: [], recent: [] }, 0), null);
  });

  it('skips videos when there is a still', () => {
    const choice = choosePhoto({ memories: [], favorites: [photo('v', 'video'), photo('s')], recent: [] }, 5);
    assert.equal(choice?.assetId, 's');
  });

  it('keeps one photo per slot and moves on with the next', () => {
    const favorites = ['a', 'b', 'c', 'd', 'e'].map((id) => photo(id));
    const sources = { memories: [], favorites, recent: [] };
    assert.equal(choosePhoto(sources, 7)?.assetId, choosePhoto(sources, 7)?.assetId);
    const seen = new Set([0, 1, 2, 3, 4, 5].map((slot) => choosePhoto(sources, slot)?.assetId));
    assert.ok(seen.size > 1, 'every slot showed the same photo');
  });
});

describe('backup summary', () => {
  it('reports progress', () => {
    assert.deepEqual(backupSummary({ pending: 0, total: 0 }), { percent: 100, headline: 'All backed up' });
    assert.equal(backupSummary({ pending: 25, total: 100 }).percent, 75);
    assert.equal(backupSummary({ pending: 1, total: 1000 }).percent, 99, 'never rounds up to 100');
  });

  it('describes the last run', () => {
    const now = new Date('2026-01-01T12:00:00Z');
    assert.equal(relativeTime(null, now), 'Not run yet');
    assert.equal(relativeTime('2026-01-01T11:59:40Z', now), 'Just now');
    assert.equal(relativeTime('2026-01-01T11:48:00Z', now), '12 min ago');
    assert.equal(relativeTime('2026-01-01T09:00:00Z', now), '3 h ago');
    assert.equal(relativeTime('2025-12-30T12:00:00Z', now), '2 days ago');
  });
});
