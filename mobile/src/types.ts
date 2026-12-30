/**
 * API shapes the mobile app uses.
 *
 * These mirror `shared/src/index.ts`, which is the source of truth — the server
 * and the web client compile against it directly. The app keeps its own copy
 * rather than consuming the workspace package because Metro's monorepo
 * resolution adds real fragility for very little gain at this size.
 *
 * If you change a field in the shared contract, change it here too.
 */

export type AssetType = 'image' | 'video';
export type DerivativeStatus = 'pending' | 'ready' | 'failed';

export interface User {
  id: string;
  email: string;
  name: string;
  isAdmin: boolean;
  quotaBytes: number | null;
  usageBytes: number;
  createdAt: string;
  twoFactorEnabled?: boolean;
  /** Their colour theme (lib/tint). */
  theme?: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface AuthResponse extends AuthTokens {
  user: User;
}

export interface ServerInfo {
  name: string;
  version: string;
  apiVersion: number;
  needsOnboarding: boolean;
  allowRegistration: boolean;
  /** Missing from servers older than share links on the phone. */
  publicUrl?: string;
  features: { ml: boolean; video: boolean; sharing: boolean };
}

export interface AssetExif {
  make: string | null;
  model: string | null;
  lens: string | null;
  fNumber: number | null;
  exposureTime: string | null;
  iso: number | null;
  focalLength: number | null;
  latitude: number | null;
  longitude: number | null;
  city: string | null;
  state: string | null;
  country: string | null;
}

export interface MotionPhoto {
  /** The clip's length; null when its header does not say. */
  durationMs: number | null;
}

export interface Asset {
  id: string;
  ownerId: string;
  type: AssetType;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  takenAt: string;
  takenAtOffset: string | null;
  isFavorite: boolean;
  isArchived: boolean;
  deletedAt: string | null;
  thumbStatus: DerivativeStatus;
  checksum: string;
  /**
   * The colour the photo is mostly made of, '#rrggbb', from its thumbnail.
   * Null until the server has measured it; absent from older servers and from
   * photos only on the phone. The viewer tints its background by it (lib/ambient).
   */
  dominantColor?: string | null;
  /**
   * A ThumbHash of the photo, base64, from its thumbnail. Images draw it as a
   * blurred placeholder while the real one loads. Null until the server has
   * made it; absent from older servers and from photos only on the phone.
   */
  thumbhash?: string | null;
  exif: AssetExif | null;
  /**
   * A video's scrubbing previews, at `/assets/:id/storyboard`. Not there for
   * stills, videos only on this phone, ones the server has not made one for
   * yet, or from a server too old to make them.
   */
  storyboard?: VideoStoryboard | null;
  /**
   * A motion photo: a still with a short clip in the same file, as Samsung
   * and Pixel cameras write. The clip is at `/assets/:id/motion`. Absent from
   * servers too old to look, and from photos only on the phone.
   */
  motionPhoto?: MotionPhoto | null;
  createdAt: string;
  updatedAt: string;
  /**
   * App-only, never sent by the server: this photo's file on this phone, when
   * it has one. A photo that is only on the phone has an id of `local-…`.
   */
  local?: LocalCopy;
  /** Only on a group's photos: how many of the group's people it shows. */
  groupPeople?: number;
}

/**
 * How a storyboard image is laid out: `frameCount` frames in rows of
 * `columns` from the top left, each `frameWidth` × `frameHeight` pixels.
 * Frame i stands for the video from `i * intervalMs` to `(i + 1) * intervalMs`.
 */
export interface VideoStoryboard {
  columns: number;
  rows: number;
  frameCount: number;
  frameWidth: number;
  frameHeight: number;
  intervalMs: number;
}

export interface LocalCopy {
  /** The phone's media library id. */
  id: string;
  /** Readable file address, shown directly instead of downloading. */
  uri: string;
  /** False while it is only on the phone. */
  backedUp: boolean;
}

/** What this phone has backed up: its own ids for the files, and what they became. */
export interface DeviceAssetsResponse {
  deviceAssetIds: string[];
  /** Missing from servers older than the gallery. */
  assets?: { deviceAssetId: string; assetId: string; fileSize?: number; locked?: true }[];
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}

/** Photos that look nearly the same, the one to keep first in each group. */
export interface DuplicatesResponse {
  /** False when the server has no image understanding (ML) to compare photos with. */
  available: boolean;
  groups: Asset[][];
}

/** Lookalikes shown in the timeline as one photo. */
export interface StacksResponse {
  /** False when the server has no image understanding (ML) to compare photos with. */
  available: boolean;
  /** Each stack's photos, by id, the cover (the one shown) first. */
  stacks: { cover: string; ids: string[] }[];
}

/** Copies of the same picture saved in different files. */
export interface CopiesResponse {
  /** Each group starts with the one to keep. */
  groups: Asset[][];
  /** Photos not yet compared, while older ones are fingerprinted. */
  pending: number;
}

/** A photo's place on the map. */
export interface PlacePoint {
  id: string;
  lat: number;
  lng: number;
  takenAt: string;
  updatedAt: string;
}

/** A public link to an album or photo; its address is {public URL}/s/{key}. */
export interface ShareLink {
  id: string;
  key: string;
  albumId: string | null;
  assetId: string | null;
  hasPassword: boolean;
  allowDownload: boolean;
  expiresAt: string | null;
  viewCount: number;
  createdAt: string;
}

/** A person's one PIN for all the locked albums they own or are in. Null until they choose one. */
export interface AlbumPin {
  length: number | null;
}

export interface Album {
  id: string;
  ownerId: string;
  name: string;
  description: string | null;
  coverAssetId: string | null;
  /** The cover photo's ThumbHash, for a blurred cover while it loads. Absent from older servers. */
  coverThumbhash?: string | null;
  assetCount: number;
  /** It has a password; until it is given, no cover and a count of 0. Absent from older servers. */
  locked?: boolean;
  /** While locked: how many digits your PIN has. Null when its password is from before PINs. */
  pinLength?: number | null;
  /** Locked, and you have yet to choose a PIN of your own to open it with. */
  needsPin?: boolean;
  /** Its owner chose to show no cover. */
  coverHidden?: boolean;
  sharedWith: AlbumMember[];
  ownerName: string;
  /** Whether you can add photos to it (always, for its owner). */
  canEdit: boolean;
  /** Set when it mirrors an album on one of your phones; null otherwise (and for others). */
  mirror?: AlbumMirror | null;
  createdAt: string;
  updatedAt: string;
}

/** The phone album an album mirrors: the app's id for the phone, and the album's id on it. */
export interface AlbumMirror {
  deviceId: string;
  sourceId: string;
}

/** What syncing one phone album did. */
export interface AlbumMirrorResult {
  album: Album | null;
  created: boolean;
  adopted: boolean;
  added: number;
  removed: number;
}

/** Someone an album is shared with, and whether they can add to it. */
export interface AlbumMember {
  id: string;
  name: string;
  email: string;
  canEdit: boolean;
}

/** A link that lets whoever has it join a shared album. */
export interface AlbumInvite {
  token: string;
  canEdit: boolean;
  expiresAt: string;
}

/** What an invitation link shows before it is accepted (GET /api/invites/:token). */
export interface InviteInfo {
  albumId: string;
  albumName: string;
  invitedBy: string;
  assetCount: number;
  canEdit: boolean;
  /** A cover is served at /api/invites/:token/cover. */
  hasCover: boolean;
  /** Whether someone without an account can create one through this link. Always true while it is valid. */
  canRegister: boolean;
}

export interface ActivityUser {
  id: string;
  name: string;
}

/** One entry in a shared album's feed. */
export interface AlbumActivity {
  id: string;
  kind: 'added' | 'comment' | 'joined';
  user: ActivityUser | null;
  /** The caption photos came with, or what a comment says. */
  body: string | null;
  /** A comment on one photo. */
  assetId: string | null;
  /** The photos an 'added' post brought that are still in the album (the first few). */
  assets: Asset[];
  /** How many photos it brought that are still in the album. */
  assetCount: number;
  createdAt: string;
}

export interface ActivityPage {
  items: AlbumActivity[];
  /** Pass as ?before= for older entries; null at the beginning. */
  nextBefore: string | null;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  mine: boolean;
  names: string[];
}

export interface PhotoComment {
  id: string;
  user: ActivityUser | null;
  body: string;
  createdAt: string;
}

/** A photo's place in a shared album: who added it, with what caption, and what people made of it. */
export interface PhotoSocial {
  addedBy: ActivityUser | null;
  addedAt: string | null;
  caption: string | null;
  reactions: ReactionSummary[];
  comments: PhotoComment[];
}

/** Something new in a shared album, for a phone that polls rather than receives pushes. */
export interface ActivityNotice {
  id: string;
  albumId: string;
  albumName: string;
  kind: AlbumActivity['kind'];
  userName: string;
  body: string | null;
  count: number;
  assetId: string | null;
  createdAt: string;
}


export interface Person {
  id: string;
  name: string | null;
  coverFaceId: string | null;
  faceCount: number;
  assetCount: number;
  isHidden: boolean;
  createdAt: string;
}

/**
 * A named group of people ("Family"). Its photos are the ones with any of its
 * people in them, or with `matchAll`, only those with all of them together.
 */
export interface PeopleGroup {
  id: string;
  name: string;
  matchAll: boolean;
  people: { id: string; name: string | null; coverFaceId: string | null }[];
  assetCount: number;
  coverAssetId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Two people who look like the same person; merge `merge` into `keep`. */
export interface PersonMergeSuggestion {
  keep: Person;
  merge: Person;
  similarity: number;
}

export interface SearchHit {
  asset: Asset;
  /** Cosine similarity, 0..1. */
  score: number;
}

/** Something a search took from the words typed, shown so it can be taken back. */
export interface SearchFilter {
  kind: 'person' | 'group' | 'place' | 'date' | 'video';
  label: string;
  /** The words it came from. Sent back as `literal` to undo it. */
  source: string;
  coverFaceId: string | null;
}

/** People, dates and what photos show, searched for at once. */
export interface CombinedSearch {
  filters: SearchFilter[];
  /** What was left to look for in the photos; empty when the filters said it all. */
  text: string;
  /** Nothing matched `text`, so these are all the photos the filters fit. */
  textIgnored: boolean;
  assets: Asset[];
  order: 'relevance' | 'date';
  /** There are more than were sent. */
  hasMore: boolean;
}

export interface SearchStatus {
  enabled: boolean;
  model: string;
  state: 'disabled' | 'loading' | 'ready' | 'error';
  message: string;
  total: number;
  indexed: number;
  pending: number;
}

export interface FaceStatus {
  enabled: boolean;
  state: 'disabled' | 'loading' | 'ready' | 'error';
  message: string;
  scanned: number;
  total: number;
  pending: number;
  people: number;
  faces: number;
}

/**
 * One year's photos from today's date in an earlier year.
 *
 * The label is the client's job: only the phone knows the viewer's language
 * and what "today" means where they are standing.
 */
export interface Memory {
  year: number;
  /** 1 = last year. Never 0; today is not a memory. */
  yearsAgo: number;
  /** The camera-local date, YYYY-MM-DD. */
  date: string;
  /** Total that day, which can exceed `assets.length`. */
  assetCount: number;
  assets: Asset[];
}

// --- server settings (admin) -----------------------------------------------

export type ServerSettingValue = boolean | number | string;

export interface ServerSetting {
  key: string;
  label: string;
  description: string;
  group: string;
  type: 'boolean' | 'number' | 'string';
  value: ServerSettingValue;
  containerValue: ServerSettingValue;
  overridden: boolean;
  restartRequired: boolean;
  pendingRestart: boolean;
  min?: number;
  max?: number;
  integer?: boolean;
  scale?: number;
  unit?: string;
  placeholder?: string;
}

export interface FixedServerSetting {
  key: string;
  label: string;
  value: string;
  description: string;
}

export interface ServerSettingsResponse {
  settings: ServerSetting[];
  fixed: FixedServerSetting[];
}

/** What a device says about its own upload (PUT /api/uploads/:deviceId). */
export interface UploadActivityReport {
  deviceName: string;
  kind: 'web' | 'phone' | 'desktop';
  /** Waiting: for the connection to come back. */
  state: 'uploading' | 'waiting' | 'done';
  /** Tells one run from the next on the same device. */
  startedAt: string;
  total: number;
  /** Dealt with, those already in the library included; failures are not. */
  done: number;
  failed: number;
  album: string | null;
  current: { name: string; progress: number } | null;
}

export interface UploadActivity extends Omit<UploadActivityReport, 'state'> {
  deviceId: string;
  /** Stopped: nothing heard for a while. Its page was closed, or it lost its connection. */
  state: UploadActivityReport['state'] | 'stopped';
  updatedAt: string;
  /** Since it was last heard from, by the server's clock. */
  secondsAgo: number;
}
