import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { Asset } from '../types';
import { isLocalOnly, mergeGallery, type GalleryInput, type LocalItem } from './gallery';

function serverAsset(id: string, takenAt: string): Asset {
  return {
    id,
    ownerId: 'u1',
    type: 'image',
    originalFilename: `${id}.jpg`,
    mimeType: 'image/jpeg',
    fileSize: 1,
    width: 4000,
    height: 3000,
    durationMs: null,
    takenAt,
    takenAtOffset: null,
    isFavorite: false,
    isArchived: false,
    deletedAt: null,
    thumbStatus: 'ready',
    checksum: id,
    exif: null,
    createdAt: takenAt,
    updatedAt: takenAt,
  };
}

function localItem(id: string, takenAt: string): LocalItem {
  return { id, uri: `file:///dcim/${id}.jpg`, filename: `${id}.jpg`, type: 'image', width: 4000, height: 3000, durationMs: null, takenAt };
}

const base: GalleryInput = {
  server: [],
  serverComplete: true,
  online: true,
  local: [],
  links: {},
  backedUp: new Set(),
};

const ids = (list: Asset[]) => list.map((asset) => asset.id);

describe('the gallery timeline', () => {
  it('shows a photo on both the phone and the server once, with the phone file', () => {
    const merged = mergeGallery({
      ...base,
      server: [serverAsset('s1', '2026-11-20T10:00:00.000Z')],
      local: [localItem('m1', '2026-11-20T10:00:00.000Z')],
      links: { m1: 's1' },
      backedUp: new Set(['m1']),
    });
    assert.deepEqual(ids(merged), ['s1']);
    assert.deepEqual(merged[0]!.local, { id: 'm1', uri: 'file:///dcim/m1.jpg', backedUp: true });
  });

  it('mixes in phone-only photos by date, marked as not backed up', () => {
    const merged = mergeGallery({
      ...base,
      server: [serverAsset('s2', '2026-11-22T10:00:00Z'), serverAsset('s1', '2026-11-20T10:00:00Z')],
      local: [localItem('new', '2026-11-28T09:00:00.000Z'), localItem('mid', '2026-11-21T09:00:00.000Z')],
    });
    assert.deepEqual(ids(merged), ['local-new', 's2', 'local-mid', 's1']);
    assert.equal(merged[0]!.local?.backedUp, false);
    assert.ok(isLocalOnly(merged[0]!));
    assert.ok(!isLocalOnly(merged[1]!));
  });

  it('leaves out backed-up phone photos while online, even without a known link', () => {
    const merged = mergeGallery({
      ...base,
      server: [serverAsset('s1', '2026-11-20T10:00:00Z')],
      local: [localItem('m1', '2026-11-21T10:00:00Z')],
      backedUp: new Set(['m1']),
    });
    assert.deepEqual(ids(merged), ['s1']);
  });

  it('keeps a just-backed-up photo in view until the server list has it', () => {
    const merged = mergeGallery({
      ...base,
      server: [serverAsset('s1', '2026-11-20T10:00:00Z')],
      local: [localItem('m2', '2026-11-28T10:00:00Z')],
      links: { m2: 's2' },
      backedUp: new Set(['m2']),
    });
    assert.deepEqual(ids(merged), ['local-m2', 's1']);
    assert.equal(merged[0]!.local?.backedUp, true);
  });

  it('holds back phone photos older than the server pages loaded so far', () => {
    const input = {
      ...base,
      server: [serverAsset('s1', '2026-11-20T10:00:00Z')],
      local: [localItem('old', '2025-01-01T10:00:00Z')],
    };
    assert.deepEqual(ids(mergeGallery({ ...input, serverComplete: false })), ['s1']);
    assert.deepEqual(ids(mergeGallery({ ...input, serverComplete: true })), ['s1', 'local-old']);
  });

  it('shows everything on the phone when offline', () => {
    const merged = mergeGallery({
      ...base,
      online: false,
      serverComplete: false,
      server: [serverAsset('s1', '2026-11-20T10:00:00Z')],
      local: [localItem('m1', '2026-11-25T10:00:00Z'), localItem('m0', '2024-01-01T10:00:00Z')],
      backedUp: new Set(['m1', 'm0']),
    });
    assert.deepEqual(ids(merged), ['local-m1', 's1', 'local-m0']);
    assert.equal(merged[0]!.local?.backedUp, true);
  });

  it("leaves out the phone's copy of a photo behind a password, online or not", () => {
    for (const online of [true, false]) {
      const merged = mergeGallery({
        ...base,
        online,
        local: [localItem('m1', '2026-11-25T10:00:00Z'), localItem('m2', '2026-11-24T10:00:00Z')],
        links: { m1: 's1' },
        backedUp: new Set(['m1']),
        locked: new Set(['m1']),
      });
      assert.deepEqual(ids(merged), ['local-m2']);
    }
  });

  it('shows only the phone when the server has nothing yet', () => {
    const merged = mergeGallery({ ...base, local: [localItem('m1', '2026-11-25T10:00:00Z')] });
    assert.deepEqual(ids(merged), ['local-m1']);
  });
});
