import type { ActivityNotice } from '../types';

/**
 * Which news of shared albums the phone announces, and in what words. The
 * asking, showing and remembering come from notifications.ts; kept apart from
 * them, and free of React Native imports, so it can be unit-tested.
 */

/** What a notice says, as the server's pushes word it. */
export function noticeText(notice: ActivityNotice): string {
  switch (notice.kind) {
    case 'added': {
      const what = `${notice.userName} added ${notice.count === 1 ? 'a photo' : `${notice.count} photos`}`;
      return notice.body ? `${what}: ${notice.body}` : what;
    }
    case 'comment':
      return notice.assetId ? `${notice.userName} on a photo: ${notice.body ?? ''}` : `${notice.userName}: ${notice.body ?? ''}`;
    case 'joined':
      return `${notice.userName} joined`;
  }
}

/** One notification to show: several things in one album become one. */
export interface NoticeToShow {
  title: string;
  body: string;
  data: { albumId: string; assetId?: string; kind: ActivityNotice['kind'] };
}

export function noticesToShow(notices: ActivityNotice[]): NoticeToShow[] {
  const byAlbum = new Map<string, ActivityNotice[]>();
  for (const notice of notices) byAlbum.set(notice.albumId, [...(byAlbum.get(notice.albumId) ?? []), notice]);
  return [...byAlbum].map(([albumId, group]) => {
    const latest = group[group.length - 1]!;
    return {
      title: latest.albumName,
      body: group.length === 1 ? noticeText(latest) : `${noticeText(latest)} (and ${group.length - 1} more)`,
      data: { albumId, assetId: latest.assetId ?? undefined, kind: latest.kind },
    };
  });
}

/**
 * The ones that happened after the newest one already shown. Servers before
 * the fix send that one again every time (they compare their microseconds
 * with the phone's milliseconds), so the phone checks for itself.
 */
export function unseenNotices(notices: ActivityNotice[], lastSeen: string): ActivityNotice[] {
  const seen = Date.parse(lastSeen);
  return notices.filter((notice) => !(Date.parse(notice.createdAt) <= seen));
}

export interface NoticeCheckDeps {
  /** When the newest notice shown happened, or null if this phone should not announce anything itself. */
  readLastSeen: () => Promise<string | null>;
  writeLastSeen: (at: string) => Promise<void>;
  /** What happened since, oldest first. */
  fetch: (since: string) => Promise<ActivityNotice[]>;
  show: (notice: NoticeToShow) => Promise<void>;
}

/**
 * Makes the check for news. One at a time: the app opening asks from several
 * places at once, and two checks side by side would each read the same marker
 * and announce the same news.
 */
export function makeNoticeCheck(deps: NoticeCheckDeps): () => Promise<void> {
  const check = async () => {
    const lastSeen = await deps.readLastSeen();
    if (!lastSeen) return;
    const notices = unseenNotices(await deps.fetch(lastSeen), lastSeen);
    if (notices.length === 0) return;
    // Remembered before showing: if the system ends the app half-way (as it
    // does with background work), a notice may go missing, but is never repeated.
    await deps.writeLastSeen(notices[notices.length - 1]!.createdAt);
    for (const notice of noticesToShow(notices)) await deps.show(notice).catch(() => {});
  };

  let running: Promise<void> | null = null;
  return () => {
    running ??= check().finally(() => {
      running = null;
    });
    return running;
  };
}
