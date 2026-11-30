import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  backupSummary,
  chooseCollage,
  choosePhoto,
  chooseRecent,
  chooseRotation,
  formatBytes,
  rotationIndex,
  relativeTime,
  type PhotoCandidate,
} from './pick';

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

describe('collage and recent', () => {
  const ids = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => photo(`${prefix}${i}`));

  it('fills the collage from memories first, titled by how long ago', () => {
    const collage = chooseCollage(
      { memories: [{ yearsAgo: 2, assets: ids(6, 'm') }], favorites: ids(4, 'f'), recent: [] },
      3,
    );
    assert.equal(collage?.title, '2 years ago today');
    assert.equal(collage?.assetIds.length, 4);
    assert.ok(collage?.assetIds.every((id) => id.startsWith('m')));
    assert.equal(new Set(collage?.assetIds).size, 4, 'no photo twice');
  });

  it('says "On this day" across several years, and falls back to favourites', () => {
    const several = chooseCollage(
      { memories: [{ yearsAgo: 1, assets: [photo('a')] }, { yearsAgo: 3, assets: [photo('b')] }], favorites: [], recent: [] },
      0,
    );
    assert.equal(several?.title, 'On this day');
    assert.deepEqual(several?.assetIds.sort(), ['a', 'b']);
    assert.equal(chooseCollage({ memories: [], favorites: ids(2, 'f'), recent: [] }, 0)?.title, 'Favourites');
    assert.equal(chooseCollage({ memories: [], favorites: [], recent: [] }, 0), null);
  });

  it('shows the newest stills in the recent strip', () => {
    assert.deepEqual(chooseRecent([photo('v', 'video'), ...ids(6, 'r')]), ['r0', 'r1', 'r2', 'r3']);
  });

  it('formats storage', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(1536), '1.5 KB');
    assert.equal(formatBytes(182 * 1024 ** 3), '182 GB');
  });
});

describe('a widget rotating through a person or group', () => {
  const photo = (i: number, type: 'image' | 'video' = 'image') => ({
    id: `p${i}`,
    type,
    takenAt: '2024-01-01T00:00:00Z',
    takenAtOffset: null,
  });

  it('spreads its picks across all of their photos, differently each slot', () => {
    const all = Array.from({ length: 40 }, (_, i) => photo(i));
    const picks = chooseRotation(all, 7, 6).map((p) => p.id);
    assert.equal(new Set(picks).size, 6);
    assert.notDeepEqual(chooseRotation(all, 8, 6).map((p) => p.id), picks);
  });

  it('takes every photo when there are few, and stills over videos', () => {
    assert.deepEqual(chooseRotation([photo(1), photo(2, 'video'), photo(3)], 1, 6).map((p) => p.id), ['p1', 'p3']);
  });

  it('for a group, fills up with the photos showing the most of them together', () => {
    const withPeople = (i: number, people: number) => ({ ...photo(i), people });
    const all = [
      ...Array.from({ length: 50 }, (_, i) => withPeople(i, 1)),
      ...Array.from({ length: 20 }, (_, i) => withPeople(100 + i, 2)),
      ...Array.from({ length: 3 }, (_, i) => withPeople(200 + i, 3)),
    ];
    for (const slot of [0, 1, 2, 3]) {
      const picks = chooseRotation(all, slot, 6);
      const counts = picks.map((p) => p.people);
      assert.equal(picks.length, 6);
      assert.equal(new Set(picks.map((p) => p.id)).size, 6);
      // All three of the whole group, then the rest from photos of two; none of one.
      assert.deepEqual(counts, [3, 3, 3, 2, 2, 2]);
    }
    // Plenty of whole-group photos: only those, still a different spread each slot.
    const many = Array.from({ length: 30 }, (_, i) => withPeople(300 + i, 3)).concat(all);
    const slotA = chooseRotation(many, 5, 6);
    assert.ok(slotA.every((p) => p.people === 3));
    assert.notDeepEqual(chooseRotation(many, 6, 6).map((p) => p.id), slotA.map((p) => p.id));
  });

  it('moves to the next photo every period, round and round', () => {
    const half = 30 * 60 * 1000;
    assert.equal(rotationIndex(4, 0, half), 0);
    assert.equal(rotationIndex(4, half, half), 1);
    assert.equal(rotationIndex(4, 4 * half, half), 0);
    assert.equal(rotationIndex(0, half, half), -1);
  });
});
