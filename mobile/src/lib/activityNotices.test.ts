import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { ActivityNotice } from '../types';
import { makeNoticeCheck, noticesToShow, unseenNotices, type NoticeToShow } from './activityNotices';

const notice = (id: string, createdAt: string, more: Partial<ActivityNotice> = {}): ActivityNotice => ({
  id,
  albumId: 'lake',
  albumName: 'Lake weekend',
  kind: 'added',
  userName: 'Sam',
  body: null,
  count: 3,
  assetId: 'p1',
  createdAt,
  ...more,
});

/** A phone, and a server whose events carry microseconds the phone never sees. */
function phone(events: { notice: ActivityNotice; micros: number }[], options: { showFails?: boolean } = {}) {
  let lastSeen: string | null = '2026-12-01T10:00:00.000Z';
  const shown: NoticeToShow[] = [];
  const check = makeNoticeCheck({
    readLastSeen: async () => lastSeen,
    writeLastSeen: async (at) => {
      lastSeen = at;
    },
    // As servers before the fix compared: microseconds with milliseconds.
    fetch: async (since) =>
      events
        .filter((event) => Date.parse(event.notice.createdAt) * 1000 + event.micros > Date.parse(since) * 1000)
        .map((event) => event.notice),
    show: async (next) => {
      shown.push(next);
      if (options.showFails) throw new Error('not now');
    },
  });
  return { check, shown, lastSeen: () => lastSeen, forget: () => (lastSeen = null) };
}

describe('checking for news of shared albums', () => {
  it('announces photos once, however often it checks', async () => {
    const events = [{ notice: notice('a', '2026-12-01T10:05:00.123Z'), micros: 456 }];
    const p = phone(events);
    await p.check();
    await p.check();
    await p.check();
    assert.deepEqual(p.shown.map((n) => n.body), ['Sam added 3 photos']);

    events.push({ notice: notice('b', '2026-12-01T10:20:00.001Z', { count: 1 }), micros: 9 });
    await p.check();
    await p.check();
    assert.deepEqual(p.shown.map((n) => n.body), ['Sam added 3 photos', 'Sam added a photo']);
  });

  it('announces them once when the app asks from several places at once', async () => {
    const p = phone([{ notice: notice('a', '2026-12-01T10:05:00.123Z'), micros: 456 }]);
    await Promise.all([p.check(), p.check(), p.check()]);
    assert.equal(p.shown.length, 1);
  });

  it('does not repeat itself when showing one fails', async () => {
    const p = phone([{ notice: notice('a', '2026-12-01T10:05:00.123Z'), micros: 456 }], { showFails: true });
    await p.check();
    await p.check();
    assert.equal(p.shown.length, 1);
    assert.equal(p.lastSeen(), '2026-12-01T10:05:00.123Z');
  });

  it('says nothing on a phone that gets pushes', async () => {
    const p = phone([{ notice: notice('a', '2026-12-01T10:05:00.123Z'), micros: 456 }]);
    p.forget();
    await p.check();
    assert.deepEqual(p.shown, []);
  });
});

describe('what it says', () => {
  it('makes one notification per album', () => {
    const list = noticesToShow([
      notice('a', '2026-12-01T10:05:00.000Z'),
      notice('b', '2026-12-01T10:06:00.000Z', { albumId: 'garden', albumName: 'Garden', kind: 'joined', assetId: null }),
      notice('c', '2026-12-01T10:07:00.000Z', { kind: 'comment', body: 'Gorgeous' }),
    ]);
    assert.deepEqual(
      list.map((n) => [n.title, n.body]),
      [
        ['Lake weekend', 'Sam on a photo: Gorgeous (and 1 more)'],
        ['Garden', 'Sam joined'],
      ],
    );
  });

  it('keeps only what is newer than the last one shown', () => {
    const list = [notice('a', '2026-12-01T10:05:00.123Z'), notice('b', '2026-12-01T10:05:00.124Z')];
    assert.deepEqual(unseenNotices(list, '2026-12-01T10:05:00.123Z').map((n) => n.id), ['b']);
  });
});
