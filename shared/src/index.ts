/**
 * Platen API contract.
 *
 * This module is the single source of truth for every shape that crosses the
 * network. The server, the web client and the mobile app all compile against
 * it, so a breaking change here fails the build in all three places at once —
 * which is exactly what we want.
 */

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export type AssetType = 'image' | 'video';

/** Lifecycle of the derived files (thumbnail / preview) for an asset. */
export type DerivativeStatus = 'pending' | 'ready' | 'failed';

/** ISO-8601 timestamp string. Always UTC on the wire. */
export type IsoDate = string;

export const API_VERSION = 1;

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export interface User {
  id: string;
  email: string;
  name: string;
  isAdmin: boolean;
  /** null means "no quota"; bytes otherwise. */
  quotaBytes: number | null;
  usageBytes: number;
  createdAt: IsoDate;
  /** Two-step sign-in with an authenticator app is on. */
  twoFactorEnabled: boolean;
  /** Their colour theme: a name the apps know, or `hue-0` to `hue-359`. */
  theme: string;
}

export interface LoginRequest {
  email: string;
  password: string;
  /** Free-text label so users can identify sessions in settings. */
  deviceName?: string;
  /**
   * The authenticator code, or a recovery code, for accounts with two-step
   * sign-in. Without it such an account gets a 401 with error
   * "two_factor_required", and the client asks for one.
   */
  code?: string;
}

/** Returned when starting two-step sign-in setup: scan or type the secret. */
export interface TwoFactorSetup {
  secret: string;
  otpauthUrl: string;
  /** The otpauth URL as an SVG QR code. */
  qrSvg: string;
}

/** A key an iPhone shortcut sends photos with. */
export interface BackupKey {
  id: string;
  name: string;
  /** Photos and videos it has added. */
  received: number;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface NewBackupKey extends BackupKey {
  /** Shown this once. */
  key: string;
}

export interface TwoFactorStatus {
  enabled: boolean;
  recoveryCodesLeft: number;
}

export interface RegisterRequest {
  email: string;
  password: string;
  name: string;
}

export interface AuthTokens {
  accessToken: string;
  /** Opaque; exchange at POST /api/auth/refresh. */
  refreshToken: string;
  /** Seconds until accessToken expires. */
  expiresIn: number;
}

export interface AuthResponse extends AuthTokens {
  user: User;
}

/** Returned by GET /api/server/info — unauthenticated, used by the mobile app
 *  to validate a server URL before asking for credentials. */
export interface ServerInfo {
  name: string;
  version: string;
  apiVersion: number;
  /** True until the first (admin) account exists. Drives first-run setup. */
  needsOnboarding: boolean;
  allowRegistration: boolean;
  /**
   * The address people outside reach the server at (the Public URL setting).
   * Share links are built on it: the phone itself may be using a home-network
   * address nobody else can open.
   */
  publicUrl: string;
  features: {
    ml: boolean;
    video: boolean;
    sharing: boolean;
  };
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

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

export interface Asset {
  id: string;
  ownerId: string;
  type: AssetType;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  width: number | null;
  height: number | null;
  /** Video length in milliseconds; null for stills. */
  durationMs: number | null;
  /** Best known capture time: EXIF DateTimeOriginal, else file mtime. */
  takenAt: IsoDate;
  /** Original UTC offset as "+02:00", when the file recorded one. */
  takenAtOffset: string | null;
  isFavorite: boolean;
  isArchived: boolean;
  /** Set when the asset is in the trash; purged by a background job. */
  deletedAt: IsoDate | null;
  thumbStatus: DerivativeStatus;
  /** sha256 of the original bytes, hex. Clients use this to skip re-uploads. */
  checksum: string;
  /**
   * The colour the photo is mostly made of, '#rrggbb', from its thumbnail
   * (greys included). Null until the thumbnail exists. The phone's viewer
   * tints its background and accent with it.
   */
  dominantColor: string | null;
  /**
   * A ThumbHash of the photo, base64, from its thumbnail: the apps decode it
   * into a blurred preview shown while the real image loads. Null until the
   * thumbnail exists.
   */
  thumbhash: string | null;
  exif: AssetExif | null;
  /**
   * A video's scrubbing previews, served at `/assets/:id/storyboard`; null for
   * stills and for videos the server has not made one for yet.
   */
  storyboard: VideoStoryboard | null;
  /**
   * Set on a motion photo: a still with a short clip in the same file, as
   * Samsung and Pixel cameras write, or an iPhone's Live Photo, whose clip
   * came as a file of its own. The clip is at `/assets/:id/motion`.
   */
  motionPhoto: MotionPhoto | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/**
 * How a video's storyboard image is laid out: `frameCount` small frames, in
 * rows of `columns` from the top left, each `frameWidth` × `frameHeight`
 * pixels. Frame i stands for the stretch of video from `i * intervalMs` to
 * `(i + 1) * intervalMs` and was taken from its middle.
 */
export interface VideoStoryboard {
  columns: number;
  rows: number;
  frameCount: number;
  frameWidth: number;
  frameHeight: number;
  intervalMs: number;
}

export interface MotionPhoto {
  /** The clip's length; null when its header does not say. */
  durationMs: number | null;
}

/** A day-bucketed slice of the timeline. The web grid asks for buckets lazily
 *  so a 200k-photo library never ships 200k rows to the browser. */
export interface TimelineBucket {
  /** "2026-09-09" — local date of the bucket. */
  date: string;
  count: number;
}

export interface TimelineQuery {
  albumId?: string;
  personId?: string;
  favorite?: boolean;
  archived?: boolean;
  trashed?: boolean;
}

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

/**
 * Clients call this before uploading bytes. The server answers which checksums
 * it already has, so the phone can skip files that are already backed up —
 * this is what makes re-scans cheap.
 */
export interface UploadCheckRequest {
  checksums: string[];
}

export interface UploadCheckResponse {
  /** Map of checksum -> existing asset id for the ones already stored. */
  existing: Record<string, string>;
  /** The checksums in `existing` whose photo is in the trash. */
  trashed?: string[];
}

/** What one phone has backed up: its own ids for the files, and what they became. */
export interface DeviceAssetsResponse {
  deviceAssetIds: string[];
  /** `locked`: in the secure folder or a locked album, so not to be shown among the phone's own photos either. */
  assets: { deviceAssetId: string; assetId: string; fileSize: number; locked?: true }[];
}

export interface UploadResult {
  asset: Asset;
  /** True when the checksum already existed and no new bytes were written. */
  duplicate: boolean;
}

// ---------------------------------------------------------------------------
// Albums & sharing
// ---------------------------------------------------------------------------

/**
 * What entering a password gives: sent along in `X-Platen-Unlock` (several with
 * commas between), or as `unlock` in media URLs. Keep it in memory only, and
 * forget it when the person leaves.
 */
export interface UnlockResponse {
  token: string;
  /** Seconds. */
  expiresIn: number;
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
  /** The cover photo's ThumbHash (see Asset.thumbhash), for a blurred cover while it loads. */
  coverThumbhash: string | null;
  /** Its cover is not shown (the owner's choice). The cover of a locked album never is. */
  coverHidden: boolean;
  /**
   * It has a password (see UnlockResponse). Without that its photos cannot be
   * listed, and `assetCount` is 0.
   */
  locked: boolean;
  /** While locked: how many digits your PIN has. Null when its password is from before PINs. */
  pinLength: number | null;
  /** Locked, and you have yet to choose a PIN of your own to open it with. */
  needsPin: boolean;
  assetCount: number;
  /** Users this album has been shared with in-app (not public links). */
  sharedWith: AlbumMember[];
  ownerName: string;
  /** Whether the person asking can add photos to it (always, for its owner). */
  canEdit: boolean;
  /**
   * Set when the album mirrors an album on one of its owner's phones (made and
   * kept in step by the app). Null for everyone else, and for ordinary albums.
   */
  mirror: AlbumMirror | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/** The phone album an album mirrors: the app's id for the phone, and the album's id on it. */
export interface AlbumMirror {
  deviceId: string;
  sourceId: string;
}

/** What syncing one phone album did (PUT /api/albums/mirrors). */
export interface AlbumMirrorResult {
  /** The Platen album, or null when there was nothing to make it from yet. */
  album: Album | null;
  /** Made just now. */
  created: boolean;
  /** A private album made by hand with the same name (or the one asked for), now mirroring the phone album. */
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
  expiresAt: IsoDate;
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
  createdAt: IsoDate;
}

export interface ActivityPage {
  items: AlbumActivity[];
  /** Pass as ?before= for older entries; null at the beginning. */
  nextBefore: IsoDate | null;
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
  createdAt: IsoDate;
}

/** A photo's place in a shared album: who added it, with what caption, and what people made of it. */
export interface PhotoSocial {
  addedBy: ActivityUser | null;
  addedAt: IsoDate | null;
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
  createdAt: IsoDate;
}

/** Notifications in the browser: the key to subscribe with, or null when they are turned off on the server. */
export interface WebPushInfo {
  publicKey: string | null;
}

export interface CreateAlbumRequest {
  name: string;
  description?: string;
  assetIds?: string[];
}

export interface ShareLink {
  id: string;
  /** URL-safe key; the public URL is {PUBLIC_URL}/s/{key}. */
  key: string;
  albumId: string | null;
  assetId: string | null;
  hasPassword: boolean;
  allowDownload: boolean;
  expiresAt: IsoDate | null;
  viewCount: number;
  createdAt: IsoDate;
}

export interface CreateShareLinkRequest {
  albumId?: string;
  assetId?: string;
  password?: string;
  allowDownload?: boolean;
  expiresAt?: IsoDate | null;
}

// ---------------------------------------------------------------------------
// Search (ML)
// ---------------------------------------------------------------------------

export interface SearchRequest {
  /** Natural language for semantic search, e.g. "beach at sunset". */
  query: string;
  /** 0..1 — lower keeps more, noisier results. */
  threshold?: number;
  limit?: number;
}

export interface SearchHit {
  asset: Asset;
  /** Cosine similarity, 0..1. */
  score: number;
}

/** Something a search took from the words typed, shown so it can be taken back. */
export interface SearchFilter {
  kind: 'person' | 'group' | 'place' | 'date' | 'video';
  /** How it was understood: "Sam Smith", "Summer 2025", "Without Anna". */
  label: string;
  /** The words it came from, as typed. Sent back as `literal` to undo it. */
  source: string;
  /** A person's avatar, when it is one person and they have one. */
  coverFaceId: string | null;
}

/** What POST /search/combined answers: "Sam at the beach last summer". */
export interface CombinedSearch {
  filters: SearchFilter[];
  /** What was left to look for in the photos; empty when the filters said it all. */
  text: string;
  /**
   * Nothing (or nothing yet) matched `text`, so these are all the photos the
   * filters fit.
   */
  textIgnored: boolean;
  assets: Asset[];
  /** Best match first, or newest first. */
  order: 'relevance' | 'date';
  /** There are more than were sent. */
  hasMore: boolean;
}

export interface ExternalLibrary {
  id: string;
  name: string;
  /** Path relative to the server's EXTERNAL_ROOT. */
  path: string;
  exclusions: string[];
  isEnabled: boolean;
  assetCount: number;
  missingCount: number;
  lastScanAt: IsoDate | null;
  lastScanError: string | null;
  createdAt: IsoDate;
}

export interface Person {
  id: string;
  name: string | null;
  /** Face whose crop is used as the avatar; null until one is generated. */
  coverFaceId: string | null;
  faceCount: number;
  /** Distinct photos this person appears in. */
  assetCount: number;
  isHidden: boolean;
  createdAt: IsoDate;
}

/**
 * A named group of people ("Family"). Its photos are the ones with any of its
 * people in them, or with `matchAll`, only those with all of them together.
 */
/** A photo in a group's list: also says how many of the group's people it shows. */
export interface GroupAsset extends Asset {
  /** Distinct people of the group with a face in it, 1 or more. */
  groupPeople: number;
}

export interface PeopleGroup {
  id: string;
  name: string;
  matchAll: boolean;
  people: { id: string; name: string | null; coverFaceId: string | null }[];
  assetCount: number;
  /** Its newest photo, for the card. */
  coverAssetId: string | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/**
 * Two people the face grouping kept apart who look like the same person.
 * `keep` is the one to merge into: the named one, else the larger.
 */
export interface PersonMergeSuggestion {
  keep: Person;
  merge: Person;
  /** Cosine similarity of their average faces, 0..1. */
  similarity: number;
}

/** A detected face, positioned relative to the asset's preview (0..1). */
/** Where faces taken from a person go: to someone known, someone new, or (null) nobody in particular. */
export type FaceDestination = { personId: string } | { name: string } | null;

export interface Face {
  id: string;
  assetId: string;
  personId: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
  isConfirmed: boolean;
}

export interface FaceStatus {
  enabled: boolean;
  state: 'disabled' | 'loading' | 'ready' | 'error';
  message: string;
  /** Photos scanned for faces, out of those eligible. */
  scanned: number;
  total: number;
  pending: number;
  people: number;
  faces: number;
}

// ---------------------------------------------------------------------------
// Memories
// ---------------------------------------------------------------------------

/**
 * One year's photos from today's date in an earlier year.
 *
 * The label is left to the client. The server knows the year; only the client
 * knows the viewer's language and what "today" means where they are standing.
 */
/** Photos that look nearly the same (GET /api/assets/duplicates), the one to keep first in each group. */
export interface DuplicatesResponse {
  /** False when the server has no image understanding (ML) to compare photos with. */
  available: boolean;
  groups: Asset[][];
}

/** Lookalikes shown in the timeline as one photo (GET /api/assets/stacks). */
export interface StacksResponse {
  /** False when the server has no image understanding (ML) to compare photos with. */
  available: boolean;
  /** Each stack's photos, by id, the cover (the one shown) first. */
  stacks: { cover: string; ids: string[] }[];
}

/** Copies of the same picture saved in different files (GET /api/assets/copies). */
export interface CopiesResponse {
  /** Each group starts with the one to keep. */
  groups: Asset[][];
  /** Photos not yet compared, while older ones are fingerprinted. */
  pending: number;
}

/** A photo's place on the map (GET /api/assets/places). */
export interface PlacePoint {
  id: string;
  lat: number;
  lng: number;
  takenAt: IsoDate;
  /** For thumbnail addresses that change when the thumbnail does. */
  updatedAt: IsoDate;
}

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

// ---------------------------------------------------------------------------
// Jobs / server health
// ---------------------------------------------------------------------------

export type JobType =
  | 'metadata'
  | 'thumbnail'
  | 'video-poster'
  | 'embedding'
  | 'face-detect'
  | 'library-scan'
  | 'trash-purge'
  | 'file-purge'
  | 'sidecar'
  | 'sidecar-sweep'
  | 'fingerprint'
  | 'dominant-color'
  | 'thumbhash'
  | 'storyboard'
  | 'motion-photo'
  | 'live-photo';

export interface JobStats {
  type: JobType;
  pending: number;
  active: number;
  failed: number;
}

export interface CacheStatus {
  /** False when REDIS_URL is unset — the default, disk-only setup. */
  configured: boolean;
  healthy: boolean;
  lastError: string;
  hits: number;
  misses: number;
  errors: number;
  /** 0..1 across this server process's lifetime. */
  hitRate: number;
}

/** The nightly database backups, as seen in the folder they are written to. */
export interface DbBackupStatus {
  /** False when the backup folder is not mapped into the container. */
  available: boolean;
  count: number;
  latestAt: string | null;
  latestBytes: number | null;
  /** The last attempt failed, after the newest good backup. */
  error: { at: string; message: string } | null;
}

export interface ServerStats {
  cache: CacheStatus;
  /** Admins only; null for everyone else. */
  dbBackups: DbBackupStatus | null;
  users: number;
  assets: number;
  photos: number;
  videos: number;
  usageBytes: number;
  jobs: JobStats[];
  sidecars: SidecarStatus;
}

/**
 * Whether the library can describe itself without the database.
 *
 * Originals are stored under UUID filenames, so a sidecar is what carries the
 * real name, the albums and the people beside each file. This reports the last
 * reconciliation rather than counting files on every request.
 */
export interface SidecarStatus {
  /** Assets that should have one: owned, not trashed, not an external library. */
  describedAssets: number;
  lastSweepAt: string | null;
  lastSweep: { written: number; unchanged: number; failed: number } | null;
}

// ---------------------------------------------------------------------------
// Server settings (admin)
// ---------------------------------------------------------------------------

export type ServerSettingValue = boolean | number | string;

/**
 * One setting an admin can change from the web or mobile UI.
 *
 * Every one of these is also an environment variable. A value saved here wins
 * over the container's; resetting it falls back to `containerValue`.
 */
export interface ServerSetting {
  /** The environment variable name, e.g. "ENABLE_ML". */
  key: string;
  label: string;
  description: string;
  group: string;
  type: 'boolean' | 'number' | 'string';
  /** The value the server will use: the saved override, else the container's. */
  value: ServerSettingValue;
  /** From the container's environment, or the built-in default. */
  containerValue: ServerSettingValue;
  /** True when a value saved from the UI is overriding the container's. */
  overridden: boolean;
  /** Only takes effect when the container restarts. */
  restartRequired: boolean;
  /** Saved, but the running server is still on the old value until restarted. */
  pendingRestart: boolean;
  /** Numbers: bounds in stored units. */
  min?: number;
  max?: number;
  integer?: boolean;
  /**
   * Numbers: show `value / scale` labelled `unit`, so 8589934592 bytes edits as
   * 8 GiB. Clients multiply back by `scale` (and round integers) on save.
   */
  scale?: number;
  unit?: string;
  placeholder?: string;
}

/** Container-level facts the UI shows but cannot change: mounts, port, secrets. */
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

export interface UpdateServerSettingsRequest {
  /** Setting key to new value. `null` removes the override. */
  values: Record<string, ServerSettingValue | null>;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export interface ApiError {
  error: string;
  message: string;
  statusCode: number;
}

// ---------------------------------------------------------------------------
// Paged responses
// ---------------------------------------------------------------------------

export interface Page<T> {
  items: T[];
  /** Opaque cursor for the next page; null when the list is exhausted. */
  nextCursor: string | null;
  total?: number;
}

// ---------------------------------------------------------------------------
// Uploads in pieces, and what other devices are uploading
// ---------------------------------------------------------------------------

/** POST /api/assets/uploads: where to go on from, or the photo already in the library. */
export type PartialUploadStart =
  | { id: string; received: number; chunkSize: number; result?: undefined }
  | { result: UploadResult };

/** What a device says about its own upload (PUT /api/uploads/:deviceId). */
export interface UploadActivityReport {
  deviceName: string;
  kind: 'web' | 'phone' | 'desktop';
  /** Waiting: for the connection to come back. */
  state: 'uploading' | 'waiting' | 'done';
  /** Tells one run from the next on the same device. */
  startedAt: IsoDate;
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
  updatedAt: IsoDate;
  /** Since it was last heard from, by the server's clock. */
  secondsAgo: number;
}
