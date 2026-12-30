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
  it('offers your own photo favourite, an album, share and info, then edit and delete', () => {
    assert.deepEqual(viewerActions(base), ['favourite', 'album', 'share', 'delete', 'info', 'edit', 'secure']);
  });

  it('leaves out trimming where the phone cannot trim videos', () => {
    assert.deepEqual(viewerActions({ ...base, video: true, canTrim: false }), [
      'favourite',
      'album',
      'share',
      'delete',
      'info',
      'secure',
    ]);
    assert.ok(viewerActions({ ...base, video: true, canTrim: true }).includes('edit'));
    assert.ok(viewerActions({ ...base, video: false, canTrim: false }).includes('edit'), 'photos are always editable');
  });

  it('offers only what keeps a locked photo locked', () => {
    assert.deepEqual(viewerActions({ ...base, locked: true }), ['share', 'delete', 'info']);
  });

  it('offers an album only for your own photos', () => {
    assert.ok(!viewerActions({ ...base, ownPhoto: false }).includes('album'));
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
    assert.deepEqual(viewerActions({ ...base, inAlbum: true }), ['react', 'comments', 'share', 'delete', 'save', 'info', 'album']);
    assert.ok(!viewerActions({ ...base, inAlbum: true, locked: true }).includes('album'));
    assert.deepEqual(viewerActions({ ...base, inAlbum: true, ownPhoto: false, onPhone: true }), [
      'react',
      'comments',
      'share',
      'info',
    ]);
  });

  it('keeps every action on the bar when they fit', () => {
    const keys = viewerActions({ ...base, localOnly: true });
    assert.ok(keys.length <= BAR_MAX);
    assert.deepEqual(splitActions(keys), { bar: keys, more: [] });
  });

  it('turns the last place into More when they do not', () => {
    const { bar, more } = splitActions([1, 2, 3, 4, 5, 6, 7]);
    assert.deepEqual(bar, [1, 2, 3, 4, 5]);
    assert.deepEqual(more, [6, 7]);
    assert.equal(bar.length + 1, BAR_MAX, 'five actions and More');
  });

  it('never puts delete under More', () => {
    for (const localOnly of [true, false])
      for (const inAlbum of [true, false])
        for (const onPhone of [true, false])
          for (const video of [true, false])
            for (const canTrim of [true, false]) {
              const { bar } = splitActions(viewerActions({ localOnly, inAlbum, ownPhoto: true, onPhone, video, canTrim }));
              assert.ok(bar.includes('delete'));
            }
  });

  it('splits to any size', () => {
    assert.deepEqual(splitActions([1, 2, 3], 3), { bar: [1, 2, 3], more: [] });
    assert.deepEqual(splitActions([1, 2, 3, 4], 3), { bar: [1, 2], more: [3, 4] });
    assert.deepEqual(splitActions([], 3), { bar: [], more: [] });
  });
});
