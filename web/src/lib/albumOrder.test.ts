import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { organiseAlbums, toggleKind, type AlbumKind, type AlbumSort } from './albumOrder';

const album = (name: string, created: string, more: object = {}) => ({
  name,
  ownerId: 'me',
  sharedWith: [],
  assetCount: 1,
  createdAt: created,
  updatedAt: created,
  locked: false,
  ...more,
});
const albums = [
  album('Zoo', '2026-01-01', { assetCount: 9 }),
  album('album 10', '2026-03-01', { ownerId: 'you' }),
  album('Album 2', '2026-02-01', { updatedAt: '2026-09-01' }),
  album('Été', '2026-04-01', { locked: true }),
];
const show = (sort: AlbumSort, kinds: AlbumKind[] = [], search = '') => {
  const { open, locked } = organiseAlbums(albums, { sort, kinds, search, self: 'me' });
  return [open.map(({ name }) => name), locked.map(({ name }) => name)];
};

describe('organising albums', () => {
  it('sorts by date and by name, both ways, with locked ones apart', () => {
    assert.deepEqual(show('newest'), [['album 10', 'Album 2', 'Zoo'], ['Été']]);
    assert.deepEqual(show('oldest'), [['Zoo', 'Album 2', 'album 10'], ['Été']]);
    assert.deepEqual(show('az'), [['Album 2', 'album 10', 'Zoo'], ['Été']]);
    assert.deepEqual(show('za'), [['Zoo', 'album 10', 'Album 2'], ['Été']]);
    assert.equal(show('updated')[0]![0], 'Album 2');
    assert.equal(show('photos')[0]![0], 'Zoo');
  });

  it('filters by kind, one or several, and searches names whatever the case or accents', () => {
    assert.deepEqual(show('az', ['shared']), [['album 10'], []]);
    assert.deepEqual(show('az', ['regular', 'private']), [['Album 2', 'Zoo'], ['Été']]);
    assert.deepEqual(show('az', [], 'ete'), [[], ['Été']]);
    assert.deepEqual(show('az', [], ' 10 ALBUM '), [['album 10'], []]);
    assert.deepEqual(toggleKind([], 'shared'), ['shared']);
    assert.deepEqual(toggleKind(['shared'], 'shared'), []);
    assert.deepEqual(toggleKind(['shared', 'regular'], 'private'), []);
    assert.deepEqual(toggleKind(['shared'], 'all'), []);
  });
});
