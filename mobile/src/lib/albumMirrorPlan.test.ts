import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  applyMirrorResults,
  emptyMirrorState,
  isCameraRoll,
  pendingPhoneIds,
  planMirrorSync,
  signatureOf,
  type MirrorState,
  type PhoneAlbum,
} from './albumMirrorPlan';

const phone = (id: string, title: string, phoneIds: string[]): PhoneAlbum => ({ id, title, phoneIds });

/** Phone photo p1 is Platen photo a1, and so on. */
const linksFor = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, id.replace('p', 'a')]));

/** The state after a sync that sent these albums and made these Platen albums. */
function synced(albums: PhoneAlbum[], links: Record<string, string>, made: Record<string, string>): MirrorState {
  const state = emptyMirrorState('server|me');
  const plan = planMirrorSync({ phoneAlbums: albums, links, serverMirrors: [], state });
  return applyMirrorResults(state, plan, { made, removed: [] }, '2026-12-09T10:00:00.000Z');
}

describe('which phone albums are mirrored', () => {
  it('mirrors every album but the camera roll', () => {
    const plan = planMirrorSync({
      phoneAlbums: [phone('1', 'Camera', ['p1']), phone('2', 'Lake weekend', ['p1']), phone('3', 'Screenshots', ['p2'])],
      links: linksFor('p1', 'p2'),
      serverMirrors: [],
      state: emptyMirrorState('s'),
    });
    assert.deepEqual(
      plan.upserts.map((u) => u.name),
      ['Lake weekend', 'Screenshots'],
    );
  });

  it('knows the camera roll by its usual names', () => {
    for (const title of ['Camera', 'camera roll', 'DCIM', 'Recents', ' All Photos ']) assert.ok(isCameraRoll(title), title);
    assert.ok(!isCameraRoll('Camera club'));
  });

  it('leaves out the albums Platen made for photos saved from other people’s albums', () => {
    const plan = planMirrorSync({
      phoneAlbums: [phone('1', 'Sam’s birthday', ['p1']), phone('2', 'Mine', ['p2'])],
      links: linksFor('p1', 'p2'),
      serverMirrors: [],
      state: emptyMirrorState('s'),
      excludedTitles: ['sam’s  birthday'],
    });
    assert.deepEqual(
      plan.upserts.map((u) => u.sourceId),
      ['2'],
    );
  });

  it('leaves out the ones the person stopped, and empty albums never mirrored', () => {
    const state = { ...emptyMirrorState('s'), stopped: ['1'] };
    const plan = planMirrorSync({
      phoneAlbums: [phone('1', 'Stopped', ['p1']), phone('2', 'Empty', [])],
      links: linksFor('p1'),
      serverMirrors: [],
      state,
    });
    assert.deepEqual(plan.upserts, []);
  });
});

describe('albums mirrored on purpose', () => {
  it('mirrors the camera roll when the person asked for it', () => {
    const plan = planMirrorSync({
      phoneAlbums: [phone('1', 'Camera', ['p1'])],
      links: linksFor('p1'),
      serverMirrors: [],
      state: { ...emptyMirrorState('s'), included: ['1'] },
    });
    assert.deepEqual(
      plan.upserts.map((u) => u.sourceId),
      ['1'],
    );
  });

  it('keeps an album that is mirrored already in step, whatever its name now', () => {
    const state = synced([phone('1', 'Trip', ['p1'])], linksFor('p1'), { '1': 'album-1' });
    const plan = planMirrorSync({
      phoneAlbums: [phone('1', 'Camera', ['p1', 'p2'])],
      links: linksFor('p1', 'p2'),
      serverMirrors: [{ albumId: 'album-1', sourceId: '1' }],
      state,
    });
    assert.equal(plan.upserts.length, 1);
  });

  it('forgets one that is gone from the phone', () => {
    const state = { ...emptyMirrorState('s'), included: ['1'] };
    const plan = planMirrorSync({ phoneAlbums: [phone('2', 'Other', [])], links: {}, serverMirrors: [], state });
    const after = applyMirrorResults(state, plan, { made: {}, removed: [] }, 'now');
    assert.deepEqual(after.included, []);
  });
});

describe('what a mirrored album holds', () => {
  it('sends the Platen copies of what is backed up, once each, and counts the rest as pending', () => {
    const plan = planMirrorSync({
      // p3 and p4 are two phone copies of one Platen photo.
      phoneAlbums: [phone('1', 'Trip', ['p1', 'p2', 'p3', 'p4'])],
      links: { p1: 'a1', p3: 'a3', p4: 'a3' },
      serverMirrors: [],
      state: emptyMirrorState('s'),
    });
    const [upsert] = plan.upserts;
    assert.deepEqual(upsert!.assetIds, ['a1', 'a3']);
    assert.equal(upsert!.pending, 1);
    assert.equal(upsert!.allowEmpty, true);
  });

  it('asks for no empty album when every photo is accounted for but none made it to Platen', () => {
    // A folder of photos saved from someone else's album: linked, so not
    // pending, but the server will find none of them are the person's own.
    const plan = planMirrorSync({
      phoneAlbums: [phone('1', 'Saved', ['p1'])],
      links: linksFor('p1'),
      serverMirrors: [],
      state: emptyMirrorState('s'),
    });
    assert.equal(plan.upserts[0]!.allowEmpty, false);
  });
});

describe('sending only what changed', () => {
  const albums = [phone('1', 'Trip', ['p1', 'p2'])];
  const links = linksFor('p1', 'p2');

  it('sends nothing when the album is as it was', () => {
    const state = synced(albums, links, { '1': 'album-1' });
    const plan = planMirrorSync({ phoneAlbums: albums, links, serverMirrors: [{ albumId: 'album-1', sourceId: '1' }], state });
    assert.deepEqual(plan.upserts, []);
    assert.deepEqual(plan.removals, []);
  });

  it('sends it again when a photo is added, backed up or taken out, or the album renamed', () => {
    const state = synced(albums, links, { '1': 'album-1' });
    const serverMirrors = [{ albumId: 'album-1', sourceId: '1' }];
    const changes: [PhoneAlbum[], Record<string, string>][] = [
      [[phone('1', 'Trip', ['p1', 'p2', 'p3'])], linksFor('p1', 'p2', 'p3')],
      [[phone('1', 'Trip', ['p1'])], links],
      [[phone('1', 'Lake trip', ['p1', 'p2'])], links],
    ];
    for (const [phoneAlbums, nextLinks] of changes) {
      const plan = planMirrorSync({ phoneAlbums, links: nextLinks, serverMirrors, state });
      assert.equal(plan.upserts.length, 1, phoneAlbums[0]!.title);
    }
  });

  it('does not ask again for an album the server had nothing to make from', () => {
    const state = synced([phone('1', 'Saved', ['p1'])], linksFor('p1'), {});
    // The server made nothing: the sync recorded the album with no Platen album.
    const made = applyMirrorResults(
      state,
      planMirrorSync({ phoneAlbums: [phone('1', 'Saved', ['p1'])], links: linksFor('p1'), serverMirrors: [], state }),
      { made: { '1': null }, removed: [] },
      'now',
    );
    const plan = planMirrorSync({ phoneAlbums: [phone('1', 'Saved', ['p1'])], links: linksFor('p1'), serverMirrors: [], state: made });
    assert.deepEqual(plan.upserts, []);
  });

  it('fingerprints the name and the photos, in any order', () => {
    assert.equal(signatureOf('A', ['x', 'y']), signatureOf('A', ['y', 'x']));
    assert.notEqual(signatureOf('A', ['x', 'y']), signatureOf('B', ['x', 'y']));
    assert.notEqual(signatureOf('A', ['x', 'y']), signatureOf('A', ['x']));
  });
});

describe('phone albums that are gone', () => {
  const albums = [phone('1', 'Trip', ['p1', 'p2', 'p3', 'p4'])];
  const links = linksFor('p1', 'p2', 'p3', 'p4');
  const serverMirrors = [{ albumId: 'album-1', sourceId: '1' }];

  it('asks the server to take the Platen album away', () => {
    const state = synced(albums, links, { '1': 'album-1' });
    const plan = planMirrorSync({ phoneAlbums: [phone('9', 'Other', [])], links, serverMirrors, state });
    assert.deepEqual(plan.removals, ['1']);
  });

  it('removes nothing when no phone albums could be read at all', () => {
    const state = synced(albums, links, { '1': 'album-1' });
    const plan = planMirrorSync({ phoneAlbums: [], links, serverMirrors, state });
    assert.deepEqual(plan.removals, []);
  });

  it('takes a folder that vanished as another with its photos appeared as a rename (Android)', () => {
    const state = synced(albums, links, { '1': 'album-1' });
    const plan = planMirrorSync({
      phoneAlbums: [phone('2', 'Lake trip', ['p1', 'p2', 'p3', 'p4', 'p5'])],
      links,
      serverMirrors,
      state,
    });
    assert.deepEqual(plan.removals, []);
    assert.equal(plan.upserts.length, 1);
    assert.equal(plan.upserts[0]!.sourceId, '2');
    assert.equal(plan.upserts[0]!.previousSourceId, '1');

    const after = applyMirrorResults(state, plan, { made: { '2': 'album-1' }, removed: [] }, 'now');
    assert.deepEqual(Object.keys(after.mirrors), ['2']);
    assert.equal(after.mirrors['2']!.albumId, 'album-1');
  });

  it('does not take an unrelated new album for a rename', () => {
    const state = synced(albums, links, { '1': 'album-1' });
    const plan = planMirrorSync({ phoneAlbums: [phone('2', 'New', ['p1', 'p7', 'p8', 'p9'])], links, serverMirrors, state });
    assert.deepEqual(plan.removals, ['1']);
    assert.equal(plan.upserts[0]!.previousSourceId, undefined);
  });

  it('forgets one with nothing left in Platen', () => {
    const state = { ...synced(albums, links, { '1': 'album-1' }), stopped: ['8'] };
    const plan = planMirrorSync({ phoneAlbums: [phone('9', 'Other', [])], links, serverMirrors: [], state });
    assert.deepEqual(plan.forget.sort(), ['1', '8']);
  });
});

describe('a mirrored album deleted in Platen', () => {
  it('is not made again: the phone album stops being mirrored', () => {
    const albums = [phone('1', 'Trip', ['p1'])];
    const links = linksFor('p1');
    const state = synced(albums, links, { '1': 'album-1' });
    const plan = planMirrorSync({ phoneAlbums: albums, links, serverMirrors: [], state });
    assert.deepEqual(plan.stop, ['1']);
    assert.deepEqual(plan.upserts, []);

    const after = applyMirrorResults(state, plan, { made: {}, removed: [] }, 'now');
    assert.deepEqual(after.stopped, ['1']);
    assert.equal(after.mirrors['1'], undefined);
  });
});

describe('applyMirrorResults', () => {
  it('keeps an album that failed to send out of the state, so it is sent again', () => {
    const state = emptyMirrorState('s');
    const plan = planMirrorSync({
      phoneAlbums: [phone('1', 'A', ['p1']), phone('2', 'B', ['p2'])],
      links: linksFor('p1', 'p2'),
      serverMirrors: [],
      state,
    });
    const after = applyMirrorResults(state, plan, { made: { '1': 'album-1' }, removed: [] }, 'now');
    assert.deepEqual(Object.keys(after.mirrors), ['1']);
    assert.equal(after.lastSync, 'now');
  });
});

describe('pendingPhoneIds', () => {
  it('lists the phone photos of an album that are not in Platen', () => {
    const record = { albumId: 'x', title: 'T', signature: '', phoneIds: ['p1', 'p2', 'p3'] };
    assert.deepEqual(pendingPhoneIds(record, linksFor('p2')), ['p1', 'p3']);
    assert.deepEqual(pendingPhoneIds(undefined, {}), []);
  });
});
