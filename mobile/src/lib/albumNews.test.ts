import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { AlbumActivity } from '../types';
import { newsLine } from './albumNews';

const entry = (over: Partial<AlbumActivity>): AlbumActivity => ({
  id: '1',
  kind: 'comment',
  user: { id: 'r', name: 'Robin' },
  body: null,
  assetId: null,
  assets: [],
  assetCount: 0,
  createdAt: '2026-06-04T12:00:00.000Z',
  ...over,
});

describe('the news of an album', () => {
  it('says what was last done in it, on one line', () => {
    assert.equal(newsLine(entry({ kind: 'added', assetCount: 3 }), 'me'), 'Robin added 3 photos');
    assert.equal(newsLine(entry({ kind: 'joined' }), 'r'), 'You joined');
    assert.equal(newsLine(entry({ body: ' What a\n day ' }), 'me'), 'Robin: What a day');
    assert.equal(newsLine(entry({ user: null, body: '  ' }), 'me'), 'Someone commented');
  });
});
