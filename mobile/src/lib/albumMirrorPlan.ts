/**
 * The phone's own albums, mirrored as Platen albums: what to change on each
 * sync. Pure, so it can be unit-tested; albumMirror.ts reads the phone and
 * the server and carries the plan out.
 *
 * The rules:
 *
 *  - Every album on the phone is mirrored, except the camera roll (it is the
 *    whole library, which the timeline already is), the albums Platen itself
 *    makes when saving photos from someone's shared album, and the ones the
 *    person stopped. The person can mirror the camera roll too, on purpose
 *    (`included`), and an album that is mirrored already stays mirrored.
 *  - A mirrored album holds the Platen copies of its phone photos, so it fills
 *    in as backup sends them. The server only ever takes out photos the
 *    mirror put in: photos added by hand, or by people it is shared with, stay.
 *  - A phone album renamed on the phone renames the Platen album, unless the
 *    Platen album was renamed by hand (the server keeps track). Android gives
 *    a renamed folder a new id, so a folder that vanishes while one with the
 *    same photos appears is taken as a rename, and keeps its Platen album
 *    (and anyone it is shared with).
 *  - A phone album that is gone takes its Platen album with it only while
 *    that album is private and holds nothing but mirrored photos; otherwise
 *    the Platen album stays, as an ordinary album. The server decides.
 *  - A mirrored album deleted in Platen is not made again: that album stops
 *    being mirrored.
 *  - An album made by hand with the same name as a phone album becomes its
 *    mirror instead of getting a twin, unless other people can see it (the
 *    server decides this too).
 */

/** An album on the phone, with the media library ids of what is in it. */
export interface PhoneAlbum {
  id: string;
  title: string;
  phoneIds: string[];
}

/** A Platen album the server says mirrors one of this phone's albums. */
export interface ServerMirror {
  albumId: string;
  sourceId: string;
}

/** What the last sync sent for one phone album. */
export interface MirrorRecord {
  /** The Platen album, or null if the server had nothing to make yet. */
  albumId: string | null;
  title: string;
  /** Of the name and Platen photos sent: unchanged means nothing to send. */
  signature: string;
  /** What was in the phone album, to tell a renamed Android folder from a new one. */
  phoneIds: string[];
}

export interface MirrorState {
  /** Server and account the state belongs to: another sign-in starts afresh. */
  scope: string;
  /** By phone album id. */
  mirrors: Record<string, MirrorRecord>;
  /** Phone album ids the person stopped mirroring (or whose album they deleted in Platen). */
  stopped: string[];
  /** Phone album ids mirrored on purpose even though the rules leave them out (the camera roll). */
  included?: string[];
  /** ISO time of the last finished sync. */
  lastSync: string | null;
}

export function emptyMirrorState(scope: string): MirrorState {
  return { scope, mirrors: {}, stopped: [], included: [], lastSync: null };
}

export interface MirrorUpsert {
  sourceId: string;
  /** Set for a renamed Android folder: the id its Platen album was mirroring. */
  previousSourceId?: string;
  name: string;
  /** Platen photo ids of what is in the phone album and backed up. */
  assetIds: string[];
  /** Phone photos in it that are not in Platen yet. */
  pending: number;
  /**
   * Make the album even with no photos in Platen yet: its photos are waiting
   * for backup. Not set when every photo is accounted for but none is the
   * person's own (a folder of photos saved from someone else's album).
   */
  allowEmpty: boolean;
  signature: string;
  phoneIds: string[];
}

export interface MirrorPlan {
  upserts: MirrorUpsert[];
  /** Phone albums that are gone and still have a Platen album. */
  removals: string[];
  /** Phone albums whose Platen album the person deleted: stop mirroring them. */
  stop: string[];
  /** Ids to drop from the state: gone from the phone, with nothing left in Platen. */
  forget: string[];
}

/** The camera roll goes by these names: it is the whole library, not an album to share. */
const CAMERA_ROLL = new Set(['camera', 'camera roll', 'dcim', 'recents', 'recent', 'all photos']);

export const normalizeTitle = (title: string): string => title.trim().replace(/\s+/g, ' ').toLowerCase();

export function isCameraRoll(title: string): boolean {
  return CAMERA_ROLL.has(normalizeTitle(title));
}

/** A rename keeps at least this share of the photos. */
const RENAME_OVERLAP = 0.5;

function overlap(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const small = a.length <= b.length ? a : b;
  const large = new Set(a.length <= b.length ? b : a);
  let shared = 0;
  for (const id of small) if (large.has(id)) shared++;
  return shared / Math.max(a.length, b.length);
}

/** FNV-1a, twice with different seeds: a cheap fingerprint to tell "changed" from "same". */
export function signatureOf(name: string, assetIds: string[]): string {
  const text = `${name}\n${[...assetIds].sort().join(',')}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return `${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}:${assetIds.length}`;
}

export function planMirrorSync(input: {
  phoneAlbums: PhoneAlbum[];
  /** Phone media id → Platen photo id, from backup. */
  links: Record<string, string>;
  serverMirrors: ServerMirror[];
  state: MirrorState;
  /** Phone album titles never to mirror: Platen's own folders of saved shared photos. */
  excludedTitles?: Iterable<string>;
}): MirrorPlan {
  const { phoneAlbums, links, serverMirrors, state } = input;
  const excluded = new Set([...(input.excludedTitles ?? [])].map(normalizeTitle));
  const stopped = new Set(state.stopped);
  const included = new Set(state.included ?? []);
  const onServer = new Set(serverMirrors.map((mirror) => mirror.sourceId));
  const onPhone = new Set(phoneAlbums.map((album) => album.id));

  const plan: MirrorPlan = { upserts: [], removals: [], stop: [], forget: [] };

  // Deleted (or made ordinary) in Platen since the last sync: leave it be.
  for (const [sourceId, record] of Object.entries(state.mirrors)) {
    if (record.albumId !== null && !onServer.has(sourceId) && onPhone.has(sourceId)) plan.stop.push(sourceId);
  }
  const stopping = new Set(plan.stop);

  const candidates = phoneAlbums.filter(
    (album) =>
      !stopped.has(album.id) &&
      !stopping.has(album.id) &&
      (included.has(album.id) ||
        onServer.has(album.id) ||
        (!isCameraRoll(album.title) && !excluded.has(normalizeTitle(album.title)))),
  );

  // Gone from the phone, with a Platen album: a rename if a new album has its photos.
  const gone = serverMirrors.filter((mirror) => !onPhone.has(mirror.sourceId));
  const fresh = candidates.filter((album) => !onServer.has(album.id) && !state.mirrors[album.id]);
  const renamedFrom = new Map<string, string>();
  for (const mirror of gone) {
    const before = state.mirrors[mirror.sourceId]?.phoneIds ?? [];
    let best: PhoneAlbum | null = null;
    let bestScore = RENAME_OVERLAP;
    for (const album of fresh) {
      if (renamedFrom.has(album.id)) continue;
      const score = overlap(before, album.phoneIds);
      if (score >= bestScore) {
        best = album;
        bestScore = score;
      }
    }
    if (best) renamedFrom.set(best.id, mirror.sourceId);
    else plan.removals.push(mirror.sourceId);
  }
  // Safety: an empty list of phone albums is far likelier a failed read than
  // a phone with every album deleted. Remove nothing on it.
  if (phoneAlbums.length === 0) plan.removals = [];

  for (const album of candidates) {
    const previousSourceId = renamedFrom.get(album.id);
    const known = onServer.has(album.id) || previousSourceId !== undefined;
    // Nothing to mirror in an empty album that has no Platen album yet.
    if (!known && album.phoneIds.length === 0) continue;

    const assetIds: string[] = [];
    const seen = new Set<string>();
    let pending = 0;
    for (const phoneId of album.phoneIds) {
      const assetId = links[phoneId];
      if (!assetId) pending++;
      else if (!seen.has(assetId)) {
        seen.add(assetId);
        assetIds.push(assetId);
      }
    }
    const signature = signatureOf(album.title, assetIds);
    const record = state.mirrors[album.id];
    // Sent before and unchanged: skip, whether the server made an album then or not.
    if (!previousSourceId && record && record.signature === signature && (record.albumId === null || known)) {
      continue;
    }
    plan.upserts.push({
      sourceId: album.id,
      ...(previousSourceId ? { previousSourceId } : {}),
      name: album.title,
      assetIds,
      pending,
      allowEmpty: pending > 0,
      signature,
      phoneIds: album.phoneIds,
    });
  }

  const renameSources = new Set(renamedFrom.values());
  for (const sourceId of Object.keys(state.mirrors)) {
    if (!onPhone.has(sourceId) && !onServer.has(sourceId) && !renameSources.has(sourceId)) plan.forget.push(sourceId);
  }
  for (const sourceId of new Set([...state.stopped, ...included])) {
    if (!onPhone.has(sourceId) && !plan.forget.includes(sourceId)) plan.forget.push(sourceId);
  }
  return plan;
}

/** The state after a plan was carried out; `made` says which Platen album each upsert landed in. */
export function applyMirrorResults(
  state: MirrorState,
  plan: MirrorPlan,
  results: {
    made: Record<string, string | null>;
    removed: string[];
  },
  at: string,
): MirrorState {
  const mirrors = { ...state.mirrors };
  const stopped = new Set(state.stopped);
  const included = new Set(state.included ?? []);

  for (const sourceId of plan.stop) {
    delete mirrors[sourceId];
    stopped.add(sourceId);
    included.delete(sourceId);
  }
  for (const sourceId of results.removed) delete mirrors[sourceId];
  for (const sourceId of plan.forget) {
    delete mirrors[sourceId];
    stopped.delete(sourceId);
    included.delete(sourceId);
  }
  for (const upsert of plan.upserts) {
    if (!(upsert.sourceId in results.made)) continue; // failed: try again next time
    if (upsert.previousSourceId) delete mirrors[upsert.previousSourceId];
    mirrors[upsert.sourceId] = {
      albumId: results.made[upsert.sourceId] ?? null,
      title: upsert.name,
      signature: upsert.signature,
      phoneIds: upsert.phoneIds,
    };
  }
  return { scope: state.scope, mirrors, stopped: [...stopped], included: [...included], lastSync: at };
}

/** Phone photos of a mirrored album that are not in Platen yet. */
export function pendingPhoneIds(record: MirrorRecord | undefined, links: Record<string, string>): string[] {
  return (record?.phoneIds ?? []).filter((id) => !links[id]);
}
