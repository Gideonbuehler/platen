import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { Asset } from '../types';
import { applyPhotoFilter, matchesFilter } from './photoFilters';

const asset = (over: Partial<Asset>): Asset =>
  ({
    id: Math.random().toString(36),
    type: 'image',
    originalFilename: 'IMG_0001.JPG',
    isFavorite: false,
    ...over,
  }) as Asset;

describe('photo filters', () => {
  it('keeps everything under All, untouched', () => {
    const all = [asset({}), asset({ type: 'video' })];
    assert.equal(applyPhotoFilter(all, 'all'), all);
  });

  it('finds favourites and videos', () => {
    assert.equal(matchesFilter(asset({ isFavorite: true }), 'favourites'), true);
    assert.equal(matchesFilter(asset({}), 'favourites'), false);
    assert.equal(matchesFilter(asset({ type: 'video' }), 'videos'), true);
  });

  it('knows screenshots by the names phones give them', () => {
    for (const name of ['Screenshot_20240101-101010.png', 'Screen Shot 2019-03-04 at 10.00.00.png', 'screen-shot.jpg']) {
      assert.equal(matchesFilter(asset({ originalFilename: name }), 'screenshots'), true, name);
    }
    assert.equal(matchesFilter(asset({ originalFilename: 'IMG_0001.JPG' }), 'screenshots'), false);
    assert.equal(matchesFilter(asset({ type: 'video', originalFilename: 'Screenshot.mp4' }), 'screenshots'), false);
  });

  it('shows only phone photos still waiting to be backed up', () => {
    const waiting = asset({ local: { backedUp: false } as Asset['local'] });
    const sent = asset({ local: { backedUp: true } as Asset['local'] });
    const serverOnly = asset({});
    assert.deepEqual(applyPhotoFilter([waiting, sent, serverOnly], 'notBackedUp'), [waiting]);
  });
});
