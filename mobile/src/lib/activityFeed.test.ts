import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { AlbumActivity, Asset, PhotoSocial } from '../types';
import { bubblesFor, buildFeed, dayLabel, isOnlyEmoji, joinNames, mosaicLines, nameOf, soloAspect, whatWasAdded } from './activityFeed';

const sam = { id: 'sam', name: 'Sam' };
const robin = { id: 'robin', name: 'Robin' };
const photos = (...ids: string[]) => ids.map((id) => ({ id }) as Asset);
/** Local times, as the feed groups by the phone's own days. */
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

let n = 0;
const entry = (kind: AlbumActivity['kind'], createdAt: string, more: Partial<AlbumActivity> = {}): AlbumActivity => ({
  id: `e${n++}`,
  kind,
  user: sam,
  body: null,
  assetId: null,
  assets: [],
  assetCount: more.assets?.length ?? 0,
  createdAt,
  ...more,
});
const summary = (items: AlbumActivity[]) =>
  buildFeed(items).map((row) => {
    if (row.type === 'added') return `${row.user?.name} +${row.count}${row.caption ? ` “${row.caption}”` : ''}`;
    if (row.type === 'comment') return `${row.user?.name}: ${row.body}`;
    if (row.type === 'joined') return `${row.users.map((user) => user?.name).join('+')} joined`;
    return 'day';
  });

describe('the activity feed', () => {
  it('makes one post of photos someone added one after another', () => {
    const feed = buildFeed([
      entry('added', at(10, 18), { assets: photos('a', 'b') }),
      entry('added', at(10, 12), { assets: photos('c'), assetCount: 9 }),
      entry('added', at(10, 9), { assets: photos('d') }),
    ]);
    assert.deepEqual(feed.map((row) => row.type), ['day', 'added']);
    const post = feed[1]!;
    assert.ok(post.type === 'added');
    assert.equal(post.count, 12);
    assert.deepEqual(post.assets.map((asset) => asset.id), ['a', 'b', 'c', 'd']);
    assert.equal(post.createdAt, at(10, 18));
  });

  it('counts a photo that was announced twice once', () => {
    const feed = buildFeed([
      entry('added', at(10, 18), { assets: photos('a', 'b') }),
      entry('added', at(10, 12), { assets: photos('a', 'b', 'c') }),
    ]);
    const post = feed[1]!;
    assert.ok(post.type === 'added');
    assert.equal(post.count, 3);
  });

  it('keeps apart other people, other days, captions, and what came in between', () => {
    assert.deepEqual(
      summary([
        entry('added', at(11, 9), { assets: photos('a') }),
        entry('added', at(10, 20), { assets: photos('b') }),
        entry('added', at(10, 19), { assets: photos('c'), user: robin }),
        entry('added', at(10, 18), { assets: photos('d'), body: 'Day two' }),
        entry('added', at(10, 17), { assets: photos('e') }),
        entry('comment', at(10, 16), { body: 'Wow', user: robin }),
        entry('added', at(10, 15), { assets: photos('f') }),
      ]),
      ['day', 'Sam +1', 'day', 'Sam +1', 'Robin +1', 'Sam +1 “Day two”', 'Sam +1', 'Robin: Wow', 'Sam +1'],
    );
  });

  it('puts people who joined together on one line', () => {
    assert.deepEqual(summary([entry('joined', at(10, 9), { user: robin }), entry('joined', at(10, 8))]), ['day', 'Robin+Sam joined']);
  });

  it('does not change the entries it was given', () => {
    const items = [entry('added', at(10, 18), { assets: photos('a') }), entry('added', at(10, 12), { assets: photos('b') })];
    buildFeed(items);
    buildFeed(items);
    assert.equal(items[0]!.assets.length, 1);
    assert.equal(items[0]!.assetCount, 1);
  });

  it('names days as people do', () => {
    const now = new Date(2026, 11, 11, 0, 30).getTime();
    assert.equal(dayLabel(at(11, 0), now), 'Today');
    assert.equal(dayLabel(at(10, 23, 59), now), 'Yesterday');
    assert.equal(dayLabel(at(7, 12), now), new Date(2026, 11, 7).toLocaleDateString(undefined, { weekday: 'long' }));
    assert.match(dayLabel(new Date(2025, 2, 12, 9).toISOString(), now), /2025/);
    assert.doesNotMatch(dayLabel(new Date(2026, 2, 12, 9).toISOString(), now), /2026/);
  });

  it('lays out a post’s photos in full lines', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(mosaicLines), [[], [1], [2], [1, 2], [2, 2], [2, 3], [2, 3]]);
    assert.equal(soloAspect({ width: 4000, height: 3000 }), 4 / 3);
    assert.equal(soloAspect({ width: 1000, height: 4000 }), 4 / 5);
    assert.equal(soloAspect({ width: null, height: null }), 4 / 3);
  });

  it('says what was added', () => {
    const [photo, video] = [{ type: 'image' }, { type: 'video' }] as Asset[];
    assert.equal(whatWasAdded([photo!], 1), 'a photo');
    assert.equal(whatWasAdded([photo!, photo!], 12), '12 photos');
    assert.equal(whatWasAdded([video!], 1), 'a video');
    assert.equal(whatWasAdded([video!, video!], 2), '2 videos');
    assert.equal(whatWasAdded([video!, photo!], 5), '5 items');
  });

  it('names people', () => {
    assert.equal(nameOf(sam, 'sam'), 'You');
    assert.equal(nameOf(null, 'sam'), 'Someone');
    assert.equal(joinNames(['Robin', 'Alex', 'Kim', 'Jo']), 'Robin, Alex and 2 others');
  });

  it('tells emoji from words', () => {
    for (const text of ['❤️', '😂😂', '👨‍👩‍👧', '🔥 👏']) assert.equal(isOnlyEmoji(text), true, text);
    for (const text of ['ok', '10', '…', '可愛い', '한국', '', null, '❤️ this']) assert.equal(isOnlyEmoji(text), false, String(text));
  });
});

describe('the bubbles over a photo', () => {
  const social = (more: Partial<PhotoSocial>): PhotoSocial => ({
    addedBy: sam,
    addedAt: null,
    caption: null,
    reactions: [],
    comments: [],
    ...more,
  });
  const comment = (id: string, body: string, user = robin) => ({ id, user, body, createdAt: at(10, 9) });
  const texts = (value: PhotoSocial | undefined) => {
    const { shown, more } = bubblesFor(value);
    return [shown.map((bubble) => `${bubble.user?.name}: ${bubble.text}`), more];
  };

  it('shows nothing when nothing was said', () => {
    assert.deepEqual(texts(undefined), [[], 0]);
    assert.deepEqual(texts(social({})), [[], 0]);
    assert.deepEqual(texts(social({ caption: '  ', comments: [comment('1', ' ')] })), [[], 0]);
  });

  it('shows the caption and the newest comment, and counts the rest', () => {
    assert.deepEqual(texts(social({ caption: 'Day two' })), [['Sam: Day two'], 0]);
    assert.deepEqual(
      texts(social({ caption: 'Day two', comments: [comment('1', 'Wow'), comment('2', 'Nice'), comment('3', 'Where?')] })),
      [['Sam: Day two', 'Robin: Where?'], 2],
    );
  });

  it('shows the two newest comments when there is no caption', () => {
    assert.deepEqual(texts(social({ comments: [comment('1', 'Wow'), comment('2', 'Nice'), comment('3', 'Where?')] })), [
      ['Robin: Nice', 'Robin: Where?'],
      1,
    ]);
  });
});

it('is the same on the website', () => {
  const here = join(process.cwd(), 'src', 'lib');
  const body = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n').split('\n').slice(1).join('\n');
  assert.equal(
    body(join(here, '..', '..', '..', 'web', 'src', 'lib', 'activityFeed.ts')),
    body(join(here, 'activityFeed.ts')),
    'web/src/lib/activityFeed.ts and mobile/src/lib/activityFeed.ts differ',
  );
});
