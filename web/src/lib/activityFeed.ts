import type { ActivityUser, AlbumActivity, Asset, PhotoSocial } from '@platen/shared';

/*
 * What a shared album's activity feed and the viewer's bubbles show, worked
 * out from what the server sends. Pure, so it can be unit-tested.
 *
 * The phone and the website each have a copy, since they share no code:
 * mobile/src/lib/activityFeed.ts and web/src/lib/activityFeed.ts. Change them
 * together; activityFeed.test.ts fails when they differ below the imports.
 */

/** Photos shown with a post before "+N". */
export const MOSAIC_MAX = 5;

export interface AddedRow {
  type: 'added';
  id: string;
  user: ActivityUser | null;
  /** What was said with the photos. */
  caption: string | null;
  /** The first few, as many as the server sent. */
  assets: Asset[];
  count: number;
  /** Of the newest of them. */
  createdAt: string;
}

export interface CommentRow {
  type: 'comment';
  id: string;
  user: ActivityUser | null;
  body: string;
  /** The photo it is about, if it is about one. */
  assetId: string | null;
  createdAt: string;
}

export interface JoinedRow {
  type: 'joined';
  id: string;
  users: (ActivityUser | null)[];
  createdAt: string;
}

/** Above the first thing of each day. */
export interface DayRow {
  type: 'day';
  id: string;
  createdAt: string;
}

export type FeedRow = AddedRow | CommentRow | JoinedRow | DayRow;

const dayOf = (iso: string): string => {
  const date = new Date(iso);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
};

/**
 * The feed's rows, newest first, from the server's entries in that order.
 *
 * Photos one person added one after another on the same day are one post, so
 * a phone sending its album a few photos at a time does not fill the feed.
 * Something said with the photos keeps its own post, and so does anything
 * added before someone else did something.
 */
export function buildFeed(items: AlbumActivity[]): FeedRow[] {
  const rows: FeedRow[] = [];
  let day = '';
  for (const item of items) {
    const itemDay = dayOf(item.createdAt);
    const sameDay = itemDay === day;
    if (!sameDay) {
      day = itemDay;
      rows.push({ type: 'day', id: `day-${itemDay}`, createdAt: item.createdAt });
    }
    const last = rows[rows.length - 1];

    if (item.kind === 'added') {
      if (
        sameDay &&
        last?.type === 'added' &&
        !last.caption &&
        !item.body &&
        (last.user?.id ?? null) === (item.user?.id ?? null)
      ) {
        const there = new Set(last.assets.map((asset) => asset.id));
        const more = item.assets.filter((asset) => !there.has(asset.id));
        last.count += item.assetCount - (item.assets.length - more.length);
        last.assets = [...last.assets, ...more];
        continue;
      }
      rows.push({
        type: 'added',
        id: item.id,
        user: item.user,
        caption: item.body,
        assets: item.assets,
        count: item.assetCount,
        createdAt: item.createdAt,
      });
    } else if (item.kind === 'joined') {
      if (sameDay && last?.type === 'joined') last.users.push(item.user);
      else rows.push({ type: 'joined', id: item.id, users: [item.user], createdAt: item.createdAt });
    } else {
      rows.push({
        type: 'comment',
        id: item.id,
        user: item.user,
        body: item.body ?? '',
        assetId: item.assetId,
        createdAt: item.createdAt,
      });
    }
  }
  return rows;
}

/** How many photos each line of a post's mosaic holds, top to bottom. */
export function mosaicLines(count: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [1];
  if (count === 2) return [2];
  if (count === 3) return [1, 2];
  if (count === 4) return [2, 2];
  return [2, 3];
}

/** "a photo", "2 videos", and "5 items" of both. The server sends only the first few. */
export const whatWasAdded = (assets: Pick<Asset, 'type'>[], count: number): string => {
  const videos = assets.filter((asset) => asset.type === 'video').length;
  if (videos === 0) return count === 1 ? 'a photo' : `${count} photos`;
  if (videos === count) return count === 1 ? 'a video' : `${count} videos`;
  return `${count} items`;
};

/** Width over height of a photo shown on its own: its own shape, within reason. */
export function soloAspect(asset: { width: number | null; height: number | null }): number {
  if (!asset.width || !asset.height) return 4 / 3;
  return Math.min(16 / 9, Math.max(4 / 5, asset.width / asset.height));
}

/** "Today", "Yesterday", "Tuesday", then "12 March", with the year once it is not this one. */
export function dayLabel(iso: string, now = Date.now()): string {
  const date = new Date(iso);
  const today = new Date(now);
  const midnight = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((midnight(today) - midnight(date)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return date.toLocaleDateString(undefined, { weekday: 'long' });
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}),
  });
}

/** The time of day, under a day's heading. */
export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** "You", their name, or "Someone" for an account that is gone. */
export function nameOf(user: ActivityUser | null, self: string | undefined): string {
  if (!user) return 'Someone';
  return user.id === self ? 'You' : user.name || 'Someone';
}

/** "Robin", "Robin and Alex", "Robin, Alex and 2 others". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? 'Someone';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}

/** A comment that is only an emoji or two, shown big, as messaging apps do. */
export function isOnlyEmoji(text: string | null): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > 8) return false;
  // By code point, not by Unicode property class: not every JavaScript engine
  // the app runs on has those. Letters, digits and punctuation lie below the
  // arrows, and Chinese, Japanese and Korean between 0x3000 and 0xD7FF. What
  // joins and colours emoji (0x200D, 0xFE0F) goes along with them.
  return [...trimmed].every((char) => {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x200d || code === 0xfe0f || char === ' ') return true;
    return code >= 0x2190 && !(code >= 0x3000 && code <= 0xd7ff);
  });
}

/** Something said about a photo, floating over it in the viewer. */
export interface Bubble {
  id: string;
  user: ActivityUser | null;
  text: string;
}

/**
 * The bubbles over a photo: what it was added with, then the newest comment
 * (the two newest, when nothing was said with it), oldest on top. `more` is
 * how many others there are. Nothing said, nothing shown.
 */
export function bubblesFor(social: PhotoSocial | null | undefined): { shown: Bubble[]; more: number } {
  if (!social) return { shown: [], more: 0 };
  const comments = social.comments
    .filter((comment) => comment.body.trim() !== '')
    .map((comment): Bubble => ({ id: comment.id, user: comment.user, text: comment.body.trim() }));
  const caption = social.caption?.trim();
  const shown = caption
    ? [{ id: 'caption', user: social.addedBy, text: caption }, ...comments.slice(-1)]
    : comments.slice(-2);
  return { shown, more: comments.length + (caption ? 1 : 0) - shown.length };
}
