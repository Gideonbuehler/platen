import type {
  BackupKey,
  NewBackupKey,
  ActivityPage,
  Album,
  AlbumPin,
  ApiError,
  Asset,
  CombinedSearch,
  ExternalLibrary,
  Face,
  FaceDestination,
  FaceStatus,
  AlbumInvite,
  InviteInfo,
  Memory,
  Person,
  PersonMergeSuggestion,
  PeopleGroup,
  PhotoComment,
  PhotoSocial,
  PlacePoint,
  AuthResponse,
  AuthTokens,
  CreateAlbumRequest,
  Page,
  ReactionSummary,
  ServerInfo,
  ServerSettingValue,
  ServerSettingsResponse,
  ServerStats,
  TwoFactorSetup,
  TwoFactorStatus,
  PartialUploadStart,
  ShareLink,
  TimelineBucket,
  UploadActivity,
  UploadActivityReport,
  UnlockResponse,
  UploadCheckResponse,
  UploadResult,
  User,
  WebPushInfo,
} from '@platen/shared';
import { localDay } from './searchWords';
import { relockAll, unlockTokens } from './unlocks';
import { PIECES_FROM, sendInPieces, xhrSend } from './transfer';

const STORAGE_KEY = 'platen.auth';

export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

interface StoredAuth {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms at which the access token stops being valid. */
  expiresAt: number;
}

function readAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredAuth) : null;
  } catch {
    return null;
  }
}

function writeAuth(tokens: AuthTokens | null): void {
  try {
    if (!tokens) {
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    const stored: StoredAuth = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      // Refresh a minute early so a request never races the expiry.
      expiresAt: Date.now() + (tokens.expiresIn - 60) * 1000,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Private browsing with storage disabled: the session simply will not
    // survive a reload, which is acceptable.
  }
}

type AuthListener = (authenticated: boolean) => void;
const listeners = new Set<AuthListener>();

export function onAuthChange(listener: AuthListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function announce(authenticated: boolean): void {
  for (const listener of listeners) listener(authenticated);
}

export function isAuthenticated(): boolean {
  return readAuth() !== null;
}

export function getAccessToken(): string | null {
  return readAuth()?.accessToken ?? null;
}

/**
 * Single-flight refresh.
 *
 * Without this, a screen that fires eight thumbnail requests at once on a
 * stale token would kick off eight refreshes, and token rotation means seven
 * of them would fail and log the user out.
 */
let refreshInFlight: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const auth = readAuth();
    if (!auth) return null;

    try {
      const response = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: auth.refreshToken }),
      });

      // Only a refusal ends the session. A restarting server or a proxy's error
      // page says nothing about whether this sign-in is still good.
      if (response.status >= 500 || response.status === 429 || response.status === 408) return null;

      if (!response.ok) {
        // Another tab may have rotated the same token a moment earlier: the
        // server honours a refresh token exactly once, and tabs share storage.
        // Its new pair is already saved, so use that rather than sign out.
        const current = readAuth();
        if (current && current.refreshToken !== auth.refreshToken) return current.accessToken;

        writeAuth(null);
        announce(false);
        return null;
      }

      const tokens = (await response.json()) as AuthTokens;
      writeAuth(tokens);
      return tokens.accessToken;
    } catch {
      // Network failure: keep the stored refresh token so a reconnect can
      // recover the session instead of forcing a sign-in.
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  /** Skips the Authorization header (public share endpoints). */
  anonymous?: boolean;
  raw?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, anonymous, raw, headers, ...rest } = options;

  const send = async (token: string | null): Promise<Response> => {
    const finalHeaders = new Headers(headers);
    if (token && !anonymous) finalHeaders.set('Authorization', `Bearer ${token}`);
    const unlocked = anonymous ? null : unlockTokens();
    if (unlocked) finalHeaders.set('X-Platen-Unlock', unlocked);

    let payload: BodyInit | undefined;
    if (body instanceof FormData) {
      // Let the browser set the multipart boundary.
      payload = body;
    } else if (body !== undefined) {
      finalHeaders.set('Content-Type', 'application/json');
      payload = JSON.stringify(body);
    }

    return fetch(`/api${path}`, { ...rest, headers: finalHeaders, body: payload });
  };

  let auth = readAuth();

  // Proactive refresh: cheaper than letting the request 401 and retrying.
  if (!anonymous && auth && auth.expiresAt <= Date.now()) {
    await refreshAccessToken();
    auth = readAuth();
  }

  let response = await send(auth?.accessToken ?? null);

  if (response.status === 401 && !anonymous) {
    const token = await refreshAccessToken();
    if (token) {
      response = await send(token);
    } else if (!readAuth()) {
      // A refresh that merely failed to get through keeps the session.
      announce(false);
    }
  }

  // The password was changed since, or the hour is over: ask again.
  if (response.status === 423) relockAll();

  if (!response.ok) {
    let detail: ApiError | null = null;
    try {
      detail = (await response.json()) as ApiError;
    } catch {
      // Non-JSON error body (a proxy timeout page, say).
    }
    throw new ApiRequestError(
      response.status,
      detail?.error ?? 'request_failed',
      detail?.message ?? `Request failed with status ${response.status}.`,
    );
  }

  if (raw || response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

// ---------------------------------------------------------------------------
// Media URLs
//
// <img> cannot send an Authorization header, so media URLs carry the access
// token as a query parameter. The server honours it on media routes only.
// ---------------------------------------------------------------------------

/**
 * Derivative URLs carry a version stamp.
 *
 * The path `/assets/<id>/thumbnail` is stable, but its *content* is not:
 * regenerating thumbnails rewrites the file behind the same URL. Combined with
 * the year-long immutable cache the server sends, a browser that saw the old
 * image would keep showing it essentially forever — which is exactly what
 * happened when a rotation fix silently changed every derivative.
 *
 * Stamping the asset's `updatedAt` into the query string keeps the aggressive
 * caching (worth a lot on a photo grid) while guaranteeing that regenerated
 * derivatives are fetched fresh.
 */
function mediaUrl(path: string, version?: string): string {
  const token = getAccessToken();
  const params = new URLSearchParams();
  if (token) params.set('token', token);
  if (version) params.set('v', version);
  const unlocked = unlockTokens();
  if (unlocked) params.set('unlock', unlocked);
  const query = params.toString();
  return query ? `/api${path}?${query}` : `/api${path}`;
}

/** `version` should be the asset's updatedAt; omitting it risks a stale cache. */
export const assetThumbnailUrl = (id: string, version?: string) =>
  mediaUrl(`/assets/${id}/thumbnail`, version);
export const assetPreviewUrl = (id: string, version?: string) =>
  mediaUrl(`/assets/${id}/preview`, version);
export const assetOriginalUrl = (id: string, version?: string) =>
  mediaUrl(`/assets/${id}/original`, version);
export const assetDownloadUrl = (id: string, version?: string) =>
  `${mediaUrl(`/assets/${id}/original`, version)}&download=true`;

/** Both files of a Live Photo, zipped; any other photo comes as it is. */
export const assetLiveDownloadUrl = (id: string, version?: string) =>
  `${assetDownloadUrl(id, version)}&live=true`;

/** A Live or motion photo's clip; `download` gives the iPhone's own .mov. */
export const assetMotionUrl = (id: string, download = false) =>
  `${mediaUrl(`/assets/${id}/motion`)}${download ? '&download=true' : ''}`;

/** Face crops never change once written, so they can be cached hard. */
export const faceThumbnailUrl = (faceId: string) => mediaUrl(`/people/faces/${faceId}/thumbnail`);

/**
 * Public share media. A password-protected link's media needs the share token
 * the contents request returned: <img> cannot send the password header, and
 * the server only checks the password itself once per visit.
 */
function shareMediaUrl(key: string, id: string, kind: string, token?: string | null): string {
  const path = `/api/public/${key}/asset/${id}/${kind}`;
  return token ? `${path}?st=${encodeURIComponent(token)}` : path;
}

export const shareThumbnailUrl = (key: string, id: string, token?: string | null) =>
  shareMediaUrl(key, id, 'thumbnail', token);
export const sharePreviewUrl = (key: string, id: string, token?: string | null) =>
  shareMediaUrl(key, id, 'preview', token);
export const shareOriginalUrl = (key: string, id: string, token?: string | null) =>
  shareMediaUrl(key, id, 'original', token);

// ---------------------------------------------------------------------------
// Typed endpoints
// ---------------------------------------------------------------------------

/** Tries once more with a new access token if the first is refused. */
async function renewing<T>(send: (headers: Record<string, string>) => Promise<T>): Promise<T> {
  const headers = (): Record<string, string> => {
    const token = getAccessToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  };
  // The access token lasts an hour and a big import far longer, so renew it
  // here as `request` does; nothing else on the page may be making calls.
  const auth = readAuth();
  if (auth && auth.expiresAt <= Date.now()) await refreshAccessToken();
  try {
    return await send(headers());
  } catch (error) {
    if ((error as { status?: number }).status !== 401) throw error;
    if (await refreshAccessToken()) return send(headers());
    if (!readAuth()) announce(false);
    else throw new ApiRequestError(0, 'network_error', 'Could not reach the server to renew your sign-in.');
    throw error;
  }
}

/** `fetch` says no more than "TypeError" when the connection is down. */
function asNetworkError(error: unknown): never {
  if (error instanceof ApiRequestError || (error as Error).name === 'AbortError') throw error;
  throw new ApiRequestError(0, 'network_error', 'Lost the connection to the server.');
}

/** Whether the server itself answers, not a proxy standing in front of it. */
async function reachable(): Promise<boolean> {
  try {
    const response = await fetch('/api/server/info', { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    return response.ok || response.status === 429;
  } catch {
    return false;
  }
}

/** Resolves after a while, or as soon as there is reason to look again. */
function nextChance(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('online', done);
      document.removeEventListener('visibilitychange', done);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener('online', done);
    document.addEventListener('visibilitychange', done);
    signal?.addEventListener('abort', done);
  });
}

/** The server takes at most this many photos in one request. */
const SECURE_BATCH = 1000;

/** However many were selected, a batch at a time. */
async function moveSecure(path: string, ids: string[]): Promise<{ moved: number }> {
  let moved = 0;
  for (let start = 0; start < ids.length; start += SECURE_BATCH) {
    const body = { ids: ids.slice(start, start + SECURE_BATCH) };
    moved += (await request<{ moved: number }>(path, { method: 'POST', body })).moved;
  }
  return { moved };
}

export const api = {
  // --- server ---
  serverInfo: () => request<ServerInfo>('/server/info', { anonymous: true }),
  stats: () => request<ServerStats>('/server/stats'),
  users: () => request<User[]>('/server/users'),
  createUser: (body: {
    email: string;
    password: string;
    name: string;
    isAdmin?: boolean;
    quotaBytes?: number | null;
  }) => request<User>('/server/users', { method: 'POST', body }),
  updateUser: (id: string, body: Record<string, unknown>) =>
    request<User>(`/server/users/${id}`, { method: 'PATCH', body }),
  deleteUser: (id: string) => request<void>(`/server/users/${id}`, { method: 'DELETE', raw: true }),
  reindex: (what: 'thumbnails' | 'metadata' | 'embeddings') =>
    request<{ queued: number }>('/server/jobs/reindex', { method: 'POST', body: { what } }),
  twoFactorStatus: () => request<TwoFactorStatus>('/auth/2fa'),
  twoFactorSetup: (password: string) =>
    request<TwoFactorSetup>('/auth/2fa/setup', { method: 'POST', body: { password } }),
  twoFactorEnable: (code: string) =>
    request<{ recoveryCodes: string[] }>('/auth/2fa/enable', { method: 'POST', body: { code } }),
  twoFactorDisable: (password: string, code: string) =>
    request<void>('/auth/2fa/disable', { method: 'POST', body: { password, code }, raw: true }),
  serverSettings: () => request<ServerSettingsResponse>('/server/settings'),
  updateServerSettings: (values: Record<string, ServerSettingValue | null>) =>
    request<ServerSettingsResponse>('/server/settings', { method: 'PATCH', body: { values } }),

  memories: (month: number, day: number) =>
    request<Memory[]>(`/assets/memories?month=${month}&day=${day}`),

  writeSidecars: () =>
    request<{ queued: boolean }>('/server/jobs/sidecars', { method: 'POST' }),
  retryJobs: (type?: string) =>
    request<{ requeued: number }>('/server/jobs/retry', { method: 'POST', body: { type } }),

  // --- invitations to shared albums ---
  inviteInfo: (token: string) => request<InviteInfo>(`/invites/${encodeURIComponent(token)}`, { anonymous: true }),
  acceptInvite: (token: string) =>
    request<{ albumId: string }>(`/invites/${encodeURIComponent(token)}/accept`, { method: 'POST', body: {} }),

  // --- auth ---
  async login(email: string, password: string, code?: string): Promise<User> {
    const result = await request<AuthResponse>('/auth/login', {
      method: 'POST',
      anonymous: true,
      body: { email, password, code: code || undefined, deviceName: navigator.userAgent.slice(0, 100) },
    });
    writeAuth(result);
    announce(true);
    return result.user;
  },

  /** `inviteToken`: an invitation to a shared album, which lets someone sign up while sign-ups are off. */
  async register(email: string, password: string, name: string, inviteToken?: string): Promise<User> {
    const result = await request<AuthResponse>('/auth/register', {
      method: 'POST',
      anonymous: true,
      body: { email, password, name, inviteToken, deviceName: navigator.userAgent.slice(0, 100) },
    });
    writeAuth(result);
    announce(true);
    return result.user;
  },

  /** A session of its own for the desktop app's folder backup. */
  deviceSession: (deviceName: string) =>
    request<AuthTokens>('/auth/device', {
      method: 'POST',
      body: { refreshToken: readAuth()?.refreshToken ?? '', deviceName },
    }),

  async logout(): Promise<void> {
    const auth = readAuth();
    if (auth) {
      await request<void>('/auth/logout', {
        method: 'POST',
        body: { refreshToken: auth.refreshToken },
        raw: true,
      }).catch(() => {});
    }
    writeAuth(null);
    announce(false);
  },

  me: () => request<User>('/auth/me'),
  updateMe: (body: { name?: string; password?: string; currentPassword?: string; theme?: string }) =>
    request<User>('/auth/me', { method: 'PATCH', body }),
  sessions: () =>
    request<{ id: string; device_name: string | null; created_at: string; expires_at: string }[]>(
      '/auth/sessions',
    ),
  revokeSession: (id: string) =>
    request<void>(`/auth/sessions/${id}`, { method: 'DELETE', raw: true }),

  // --- an iPhone shortcut that backs up ---
  backupKeys: () => request<BackupKey[]>('/phone-backup/keys'),
  createBackupKey: (body: { name: string; password: string }) =>
    request<NewBackupKey>('/phone-backup/keys', { method: 'POST', body }),
  deleteBackupKey: (id: string) => request<void>(`/phone-backup/keys/${id}`, { method: 'DELETE', raw: true }),

  // --- notifications in this browser (lib/push.ts) ---
  webPush: () => request<WebPushInfo>('/notifications/web'),
  subscribeBrowser: (subscription: PushSubscriptionJSON) =>
    request<void>('/notifications/web', {
      method: 'POST',
      body: { endpoint: subscription.endpoint, keys: subscription.keys },
      raw: true,
    }),
  unsubscribeBrowser: (endpoint: string) =>
    request<void>('/notifications/web', { method: 'DELETE', body: { endpoint }, raw: true }),

  // --- assets ---
  timeline: (params: Record<string, string | number | boolean | undefined>) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== false) query.set(key, String(value));
    }
    return request<Page<Asset>>(`/assets?${query.toString()}`);
  },
  buckets: (params: Record<string, string | boolean | undefined> = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== false) query.set(key, String(value));
    }
    return request<TimelineBucket[]>(`/assets/timeline/buckets?${query.toString()}`);
  },
  asset: (id: string) => request<Asset>(`/assets/${id}`),
  /** Every located photo, for the map. */
  places: () => request<PlacePoint[]>('/assets/places'),

  groups: () => request<PeopleGroup[]>('/groups'),
  group: (id: string) => request<PeopleGroup>(`/groups/${id}`),
  groupAssets: (id: string) => request<{ items: Asset[]; nextCursor: string | null }>(`/groups/${id}/assets`),
  createGroup: (body: { name: string; personIds: string[]; matchAll?: boolean }) =>
    request<PeopleGroup>('/groups', { method: 'POST', body }),
  updateGroup: (id: string, body: { name?: string; personIds?: string[]; matchAll?: boolean }) =>
    request<PeopleGroup>(`/groups/${id}`, { method: 'PATCH', body }),
  deleteGroup: (id: string) => request<void>(`/groups/${id}`, { method: 'DELETE', raw: true }),
  /** Chosen photos by id, at most 2000 at a time. */
  lookupAssets: (ids: string[]) => request<Asset[]>('/assets/lookup', { method: 'POST', body: { ids } }),
  updateAsset: (id: string, body: { isFavorite?: boolean; isArchived?: boolean }) =>
    request<Asset>(`/assets/${id}`, { method: 'PATCH', body }),
  deleteAssets: (ids: string[], permanent = false) =>
    request<void>('/assets/delete', { method: 'POST', body: { ids, permanent }, raw: true }),
  restoreAssets: (ids: string[]) =>
    request<void>('/assets/restore', { method: 'POST', body: { ids }, raw: true }),
  checkUploads: (checksums: string[]) =>
    request<UploadCheckResponse>('/assets/check', { method: 'POST', body: { checksums } }),

  /** Which of these files need no upload: stored, and not sitting in the trash. */
  /** The library's copy of each of these files it already has, by checksum. */
  alreadyStored: async (checksums: string[]): Promise<Map<string, string>> => {
    const { existing, trashed = [] } = await api.checkUploads(checksums);
    // Uploading a trashed photo again is what brings it back, so send those.
    const inTrash = new Set(trashed);
    return new Map(Object.entries(existing).filter(([checksum]) => !inTrash.has(checksum)));
  },

  uploadFile: async (
    file: File,
    onProgress?: (fraction: number) => void,
    signal?: AbortSignal,
    /** Known, a large file goes in pieces and can carry on after an interruption. */
    checksum?: string | null,
  ): Promise<UploadResult> => {
    // Prove the bytes are actually readable before opening a connection.
    //
    // A file can be listed but unreadable: a OneDrive/iCloud placeholder that
    // was never downloaded, something on an unmounted network share, or a file
    // moved between being picked and being sent. XHR reports all of those as a
    // generic network error, which sends people hunting for a server problem
    // that does not exist. One byte is enough to tell.
    try {
      await file.slice(0, 1).arrayBuffer();
    } catch {
      throw new ApiRequestError(
        0,
        'file_unreadable',
        `"${file.name}" could not be read from this computer. If it lives in a cloud-synced folder, make it available offline first.`,
      );
    }

    if (file.size === 0) {
      throw new ApiRequestError(0, 'file_empty', `"${file.name}" is empty and was skipped.`);
    }

    const takenAt = new Date(file.lastModified).toISOString();
    if (checksum && file.size >= PIECES_FROM) {
      return sendInPieces(
        file,
        {
          begin: () =>
            request<PartialUploadStart>('/assets/uploads', {
              method: 'POST',
              body: { checksum, size: file.size, filename: file.name, mimeType: file.type, takenAt },
              signal,
            }).catch(asNetworkError),
          put: async (id, offset, piece, onSent) => {
            const { received } = await renewing((headers) =>
              xhrSend<{ received: number }>({
                method: 'PUT',
                url: `/api/assets/uploads/${id}?offset=${offset}`,
                body: piece,
                headers: { ...headers, 'Content-Type': 'application/octet-stream' },
                name: file.name,
                onProgress: onSent,
                signal,
              }),
            );
            return received;
          },
          complete: (id) =>
            request<UploadResult>(`/assets/uploads/${id}/complete`, { method: 'POST', signal }).catch(asNetworkError),
        },
        onProgress,
      );
    }

    return renewing((headers) => {
      const form = new FormData();
      form.append('takenAt', takenAt);
      form.append('file', file, file.name);
      return xhrSend<UploadResult>({
        method: 'POST',
        url: '/api/assets/upload',
        body: form,
        headers,
        name: file.name,
        onProgress: (sent, total) => onProgress?.(sent / total),
        signal,
      });
    });
  },

  /** Waits until the server answers. False if it already did, so waiting was not what was needed. */
  waitForServer: async (signal?: AbortSignal): Promise<boolean> => {
    if (await reachable()) return false;
    for (let wait = 3_000; !signal?.aborted; wait = Math.min(wait * 2, 30_000)) {
      await nextChance(wait, signal);
      if (await reachable()) break;
    }
    return true;
  },

  // --- what other devices are uploading ---
  uploadActivity: () => request<UploadActivity[]>('/uploads'),
  reportUpload: (deviceId: string, report: UploadActivityReport) =>
    request<UploadActivity[]>(`/uploads/${deviceId}`, { method: 'PUT', body: report }),
  forgetUpload: (deviceId: string) => request<void>(`/uploads/${deviceId}`, { method: 'DELETE' }),

  // --- albums ---
  albums: () => request<Album[]>('/albums'),
  album: (id: string) => request<Album>(`/albums/${id}`),
  albumAssets: (id: string) => request<Page<Asset>>(`/albums/${id}/assets`),
  createAlbum: (body: CreateAlbumRequest) => request<Album>('/albums', { method: 'POST', body }),
  updateAlbum: (id: string, body: Record<string, unknown>) =>
    request<Album>(`/albums/${id}`, { method: 'PATCH', body }),
  /** `pin`: asked for again when the album is locked. */
  deleteAlbum: (id: string, pin?: string) =>
    request<void>(`/albums/${id}`, { method: 'DELETE', ...(pin ? { body: { pin } } : {}), raw: true }),
  // --- locks (see lib/unlocks.ts) ---
  unlockAlbum: (id: string, password: string) =>
    request<UnlockResponse>(`/albums/${id}/unlock`, { method: 'POST', body: { password } }),
  /** Whether you have a PIN for the albums you lock, and its length. */
  albumPin: () => request<AlbumPin>('/albums/pin'),
  /** Changes it, for every album you have locked. */
  changeAlbumPin: (pin: string, proof: { currentPin?: string; accountPassword?: string }) =>
    request<void>('/albums/pin', { method: 'PUT', body: { pin, ...proof }, raw: true }),
  /** Locks an album with your PIN; `pin` chooses it, the first time. */
  lockAlbum: (id: string, pin?: string) => request<UnlockResponse>(`/albums/${id}/lock`, { method: 'PUT', body: { pin } }),
  unlockAlbumForGood: (id: string, accountPassword?: string) =>
    request<void>(`/albums/${id}/lock`, { method: 'DELETE', body: { accountPassword }, raw: true }),
  unlockSecure: (password: string) =>
    request<UnlockResponse>('/secure/unlock', { method: 'POST', body: { password } }),
  securePhotos: (trashed: boolean) => request<Page<Asset>>(`/secure${trashed ? '?trashed=true' : ''}`),
  addToSecure: (ids: string[]) => moveSecure('/secure/add', ids),
  removeFromSecure: (ids: string[]) => moveSecure('/secure/remove', ids),

  /** `caption`: said with the photos, in a shared album. */
  addToAlbum: (id: string, assetIds: string[], caption?: string) =>
    request<{ added: number }>(`/albums/${id}/assets`, {
      method: 'POST',
      body: { assetIds, ...(caption ? { caption } : {}) },
    }),
  /** Files photos into an album as they upload; see the route for `batch`. */
  fileInAlbum: (id: string, assetIds: string[], batch: { id: string; done: boolean }) =>
    request<{ added: number }>(`/albums/${id}/assets`, { method: 'POST', body: { assetIds, batch } }),
  removeFromAlbum: (id: string, assetIds: string[]) =>
    request<void>(`/albums/${id}/assets`, { method: 'DELETE', body: { assetIds }, raw: true }),
  shareAlbumWith: (id: string, email: string, canEdit = false) =>
    request<Album>(`/albums/${id}/share`, { method: 'POST', body: { email, canEdit } }),
  /** A link to join the album, to text to someone. */
  createAlbumInvite: (id: string, canEdit = true) =>
    request<AlbumInvite>(`/albums/${id}/invites`, { method: 'POST', body: { canEdit } }),
  /** A shared album's feed, newest first; `before` is the last page's `nextBefore`. */
  albumActivity: (id: string, before?: string | null) =>
    request<ActivityPage>(`/albums/${id}/activity${before ? `?before=${encodeURIComponent(before)}` : ''}`),
  /** To everyone in the album, or about one photo in it. */
  comment: (id: string, body: string, assetId?: string) =>
    request<PhotoComment>(`/albums/${id}/comments`, {
      method: 'POST',
      body: { body, ...(assetId ? { assetId } : {}) },
    }),
  deleteComment: (id: string, commentId: string) =>
    request<void>(`/albums/${id}/comments/${commentId}`, { method: 'DELETE', raw: true }),
  photoSocial: (id: string, assetId: string) => request<PhotoSocial>(`/albums/${id}/assets/${assetId}/social`),
  /** Reacts to a photo, changes the reaction, or (with null) takes it back. */
  react: (id: string, assetId: string, emoji: string | null) =>
    request<ReactionSummary[]>(`/albums/${id}/assets/${assetId}/reaction`, { method: 'PUT', body: { emoji } }),
  /** Takes someone out of an album; your own id leaves it. */
  removeAlbumMember: (id: string, userId: string) =>
    request<void>(`/albums/${id}/share/${userId}`, { method: 'DELETE', raw: true }),

  // --- share links ---
  shareLinks: () => request<ShareLink[]>('/shares'),
  createShareLink: (body: {
    albumId?: string;
    assetId?: string;
    password?: string;
    allowDownload?: boolean;
    expiresAt?: string | null;
  }) => request<ShareLink>('/shares', { method: 'POST', body }),
  deleteShareLink: (id: string) => request<void>(`/shares/${id}`, { method: 'DELETE', raw: true }),

  // --- public share viewing ---
  shareInfo: (key: string) =>
    request<{ requiresPassword: boolean; allowDownload: boolean; isAlbum: boolean; title: string }>(
      `/public/${key}/info`,
      { anonymous: true },
    ),
  shareContents: (key: string, password?: string) =>
    request<{
      title: string;
      allowDownload: boolean;
      isAlbum: boolean;
      assets: Asset[];
      /** Present for password-protected links; media URLs must carry it. */
      token: string | null;
    }>(
      `/public/${key}`,
      { anonymous: true, headers: password ? { 'X-Share-Password': password } : undefined },
    ),

  // --- external libraries ---
  libraries: () => request<ExternalLibrary[]>('/libraries'),
  browseLibraries: (path = '') =>
    request<{ root: string; path: string; exists: boolean; directories: string[] }>(
      `/libraries/browse?path=${encodeURIComponent(path)}`,
    ),
  createLibrary: (body: { name: string; path: string }) =>
    request<{ id: string; queued: boolean }>('/libraries', { method: 'POST', body }),
  updateLibrary: (id: string, body: { name?: string; isEnabled?: boolean }) =>
    request<{ updated: boolean }>(`/libraries/${id}`, { method: 'PATCH', body }),
  scanLibrary: (id: string) =>
    request<{ queued: boolean }>(`/libraries/${id}/scan`, { method: 'POST' }),
  deleteLibrary: (id: string) =>
    request<{ removed: number; message: string }>(`/libraries/${id}`, { method: 'DELETE' }),

  // --- people ---
  faceStatus: () => request<FaceStatus>('/people/status'),
  people: () => request<Person[]>('/people'),
  hiddenPeople: async () =>
    (await request<Person[]>('/people?includeHidden=true')).filter((person) => person.isHidden),
  person: (id: string) => request<Person>(`/people/${id}`),
  personSuggestions: () => request<PersonMergeSuggestion[]>('/people/suggestions'),
  dismissPersonSuggestion: (a: string, b: string) =>
    request<void>('/people/suggestions/dismiss', {
      method: 'POST',
      body: { personIds: [a, b] },
      raw: true,
    }),
  personAssets: (id: string) => request<Page<Asset>>(`/people/${id}/assets`),
  personFaces: (id: string) => request<Face[]>(`/people/${id}/faces`),
  updatePerson: (id: string, body: { name?: string | null; isHidden?: boolean; coverFaceId?: string }) =>
    request<Person>(`/people/${id}`, { method: 'PATCH', body }),
  mergePeople: (id: string, personIds: string[]) =>
    request<{ merged: number; facesMoved: number }>(`/people/${id}/merge`, {
      method: 'POST',
      body: { personIds },
    }),
  /** Takes a person's faces in these photos away from them. */
  reassignFaces: (id: string, assetIds: string[], to: FaceDestination) =>
    request<{ moved: number }>(`/people/${id}/reassign`, { method: 'POST', body: { assetIds, to } }),
  detachFace: (faceId: string) =>
    request<{ personId: string }>(`/people/faces/${faceId}/detach`, { method: 'POST' }),
  facesForAsset: (assetId: string) => request<Face[]>(`/people/faces/by-asset/${assetId}`),
  rescanFaces: (full = false) =>
    request<{ queued: number }>('/people/rescan', { method: 'POST', body: { full } }),

  // --- search ---
  /**
   * People, dates and content at once. `literal` is the words not to read as a
   * person or a date after all. How close a match has to be is the server's to
   * say: it has changed units once already, and a stale copy of that number
   * here silently filtered out every result.
   */
  searchCombined: (query: string, literal: string[]) =>
    request<CombinedSearch>('/search/combined', {
      method: 'POST',
      body: { query, literal, today: localDay(new Date()) },
    }),
  searchStatus: () =>
    request<{
      enabled: boolean;
      model: string;
      state: 'disabled' | 'loading' | 'ready' | 'error';
      message: string;
      total: number;
      indexed: number;
      pending: number;
    }>('/search/status'),
};
