/**
 * Which photo the home-screen widget shows, and what it says about it.
 *
 * Pure so it can be tested; update.ts fetches the candidates.
 */

export interface PhotoCandidate {
  id: string;
  type: 'image' | 'video';
  takenAt: string;
  takenAtOffset: string | null;
  /** For a group's photos: how many of the group's people it shows. */
  people?: number;
}

export interface MemoryCandidates {
  yearsAgo: number;
  assets: PhotoCandidate[];
}

export interface WidgetPhotoChoice {
  assetId: string;
  /** "3 years ago today", "Favourite", "From your library". */
  title: string;
  /** The camera's local date, e.g. "June 4, 2021". */
  subtitle: string;
}

/** Stills first: a video's poster frame is often a blur. */
function preferStills<T extends PhotoCandidate>(items: T[]): T[] {
  const stills = items.filter((item) => item.type === 'image');
  return stills.length > 0 ? stills : items;
}

/**
 * Picks the same photo for a whole `slot` (say, a few hours), so the widget
 * does not change every time the app is opened, but a new one each slot.
 */
function pickBySlot<T>(items: T[], slot: number): T | undefined {
  if (items.length === 0) return undefined;
  // Spread consecutive slots across the list rather than walking it in order.
  const index = Math.abs(Math.imul(slot + 1, 2654435761)) % items.length;
  return items[index];
}

export function captureDateLabel(takenAt: string, offset: string | null, locale?: string): string {
  let date = new Date(takenAt);
  const match = offset ? /^([+-])(\d{2}):?(\d{2})$/.exec(offset) : null;
  if (match) {
    const sign = match[1] === '-' ? -1 : 1;
    date = new Date(date.getTime() + sign * (Number(match[2]) * 60 + Number(match[3])) * 60_000);
    return date.toLocaleDateString(locale, { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  }
  return date.toLocaleDateString(locale, { month: 'long', day: 'numeric', year: 'numeric' });
}

export function choosePhoto(
  sources: {
    memories: MemoryCandidates[];
    favorites: PhotoCandidate[];
    recent: PhotoCandidate[];
  },
  slot: number,
  locale?: string,
): WidgetPhotoChoice | null {
  // "On this day" wins whenever there is one: it is what makes a photo widget
  // worth glancing at.
  const memoryPhotos = sources.memories.flatMap((memory) =>
    memory.assets.map((asset) => ({ ...asset, yearsAgo: memory.yearsAgo })),
  );
  const memory = pickBySlot(preferStills(memoryPhotos), slot);
  if (memory) {
    return {
      assetId: memory.id,
      title: memory.yearsAgo === 1 ? '1 year ago today' : `${memory.yearsAgo} years ago today`,
      subtitle: captureDateLabel(memory.takenAt, memory.takenAtOffset, locale),
    };
  }

  const favorite = pickBySlot(preferStills(sources.favorites), slot);
  if (favorite) {
    return {
      assetId: favorite.id,
      title: 'Favourite',
      subtitle: captureDateLabel(favorite.takenAt, favorite.takenAtOffset, locale),
    };
  }

  const recent = pickBySlot(preferStills(sources.recent), slot);
  if (recent) {
    return {
      assetId: recent.id,
      title: 'From your library',
      subtitle: captureDateLabel(recent.takenAt, recent.takenAtOffset, locale),
    };
  }

  return null;
}

/** Backup progress as the widget shows it. */
export function backupSummary(stats: { pending: number; total: number }): {
  percent: number;
  headline: string;
} {
  const done = Math.max(0, stats.total - stats.pending);
  const percent = stats.total > 0 ? Math.floor((done / stats.total) * 100) : 100;
  const headline =
    stats.pending === 0
      ? 'All backed up'
      : `${stats.pending.toLocaleString()} left to back up`;
  return { percent, headline };
}

/** "Just now", "12 min ago", "3 h ago", "2 days ago". */
export function relativeTime(iso: string | null, now: Date): string {
  if (!iso) return 'Not run yet';
  const minutes = Math.round((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}


/** Up to `count` photos for the collage widget, from the same source as the photo widget. */
export function chooseCollage(
  sources: {
    memories: MemoryCandidates[];
    favorites: PhotoCandidate[];
    recent: PhotoCandidate[];
  },
  slot: number,
  count = 4,
): { title: string; assetIds: string[] } | null {
  const pickSeveral = <T extends PhotoCandidate>(items: T[]): T[] => {
    const pool = preferStills(items);
    if (pool.length <= count) return pool;
    // A window that moves with the slot, so the collage changes through the day.
    const start = Math.abs(Math.imul(slot + 7, 2654435761)) % pool.length;
    return Array.from({ length: count }, (_, i) => pool[(start + i) % pool.length]!);
  };

  const memoryPhotos = sources.memories.flatMap((memory) =>
    memory.assets.map((asset) => ({ ...asset, yearsAgo: memory.yearsAgo })),
  );
  if (memoryPhotos.length > 0) {
    const picked = pickSeveral(memoryPhotos);
    const years = new Set(picked.map((p) => p.yearsAgo));
    const only = [...years][0]!;
    return {
      title: years.size === 1 ? (only === 1 ? '1 year ago today' : `${only} years ago today`) : 'On this day',
      assetIds: picked.map((p) => p.id),
    };
  }
  if (sources.favorites.length > 0) {
    return { title: 'Favourites', assetIds: pickSeveral(sources.favorites).map((p) => p.id) };
  }
  if (sources.recent.length > 0) {
    return { title: 'From your library', assetIds: pickSeveral(sources.recent).map((p) => p.id) };
  }
  return null;
}

/** The newest `count` stills, for the recent-photos strip. */
export function chooseRecent(recent: PhotoCandidate[], count = 4): string[] {
  return preferStills(recent).slice(0, count).map((p) => p.id);
}

/** "1.4 GB", "820 MB". */
export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value < 10 && index > 0 ? value.toFixed(1) : Math.round(value)} ${units[index]}`;
}

/** Up to `count` of these, spread across all of them, a different spread each slot. */
function spread<T>(pool: T[], slot: number, count: number): T[] {
  if (pool.length <= count) return pool;
  const start = Math.abs(Math.imul(slot + 1, 2654435761)) % pool.length;
  const step = Math.floor(pool.length / count);
  return Array.from({ length: count }, (_, i) => pool[(start + i * step) % pool.length]!);
}

/**
 * A rotation for a widget showing one person or group: up to `count` photos
 * spread across all of theirs, a different spread each slot.
 *
 * For a group, photos with more of its people come first: the rotation fills
 * from the photos showing the most of them together, and only reaches down to
 * photos with fewer once those run out. A group widget is there for "us", so a
 * photo of the whole family beats one of a single member.
 */
export function chooseRotation<T extends PhotoCandidate>(items: T[], slot: number, count: number): T[] {
  const pool = preferStills(items);
  const tiers = new Map<number, T[]>();
  for (const item of pool) {
    const people = item.people ?? 0;
    const tier = tiers.get(people);
    if (tier) tier.push(item);
    else tiers.set(people, [item]);
  }

  const picked: T[] = [];
  for (const people of [...tiers.keys()].sort((a, b) => b - a)) {
    if (picked.length >= count) break;
    picked.push(...spread(tiers.get(people)!, slot, count - picked.length));
  }
  return picked;
}

/** Which of a rotation's photos to show at `now`: the next one every `everyMs`. */
export function rotationIndex(length: number, now: number, everyMs: number): number {
  if (length <= 0) return -1;
  return Math.floor(now / everyMs) % length;
}
