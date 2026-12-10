import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { BAR_MAX, splitActions, viewerActions, type ViewerContext } from './viewerActions';

const base: ViewerContext = {
  localOnly: false,
  inAlbum: false,
  ownPhoto: true,
  onPhone: false,
  video: false,
  canTrim: true,
};

describe('viewer actions', () => {
  it('offers a photo in Platen favourite, share, edit, info and delete', () => {
    assert.deepEqual(viewerActions(base), ['favourite', 'share', 'edit', 'info', 'delete']);
  });

  it('leaves out trimming where the phone cannot trim videos', () => {
    assert.deepEqual(viewerActions({ ...base, video: true, canTrim: false }), ['favourite', 'share', 'info', 'delete']);
    assert.ok(viewerActions({ ...base, video: true, canTrim: true }).includes('edit'));
    assert.ok(viewerActions({ ...base, video: false, canTrim: false }).includes('edit'), 'photos are always editable');
  });

  it('shows a photo only on the phone with its backup state, and no info', () => {
    assert.deepEqual(viewerActions({ ...base, localOnly: true, onPhone: true }), [
      'favourite',
      'share',
      'edit',
      'backup',
      'delete',
    ]);
  });

  it("puts what people say first in a shared album, and only lets you delete your own", () => {
    assert.deepEqual(viewerActions({ ...base, inAlbum: true }), ['react', 'comments', 'share', 'save', 'info', 'delete']);
    assert.deepEqual(viewerActions({ ...base, inAlbum: true, ownPhoto: false, onPhone: true }), [
      'react',
      'comments',
      'share',
      'info',
    ]);
  });

  it('keeps every action on the bar when they fit', () => {
    const keys = viewerActions(base);
    assert.ok(keys.length <= BAR_MAX);
    assert.deepEqual(splitActions(keys), { bar: keys, more: [] });
  });

  it('turns the last place into More when they do not', () => {
    const keys = viewerActions({ ...base, inAlbum: true });
    const { bar, more } = splitActions(keys);
    assert.deepEqual(bar, ['react', 'comments', 'share', 'save']);
    assert.deepEqual(more, ['info', 'delete']);
    assert.equal(bar.length + 1, BAR_MAX, 'four actions and More');
  });

  it('splits to any size', () => {
    assert.deepEqual(splitActions([1, 2, 3], 3), { bar: [1, 2, 3], more: [] });
    assert.deepEqual(splitActions([1, 2, 3, 4], 3), { bar: [1, 2], more: [3, 4] });
    assert.deepEqual(splitActions([], 3), { bar: [], more: [] });
  });
});
