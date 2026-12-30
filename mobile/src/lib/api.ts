import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { localDay } from './searchWords';
import { relockAll, unlockHeaders, unlockQuery } from './unlocks';
import { normaliseServerUrl } from './url';
import type {
  AlbumMirrorResult,
  Album,
  AlbumPin,
  Asset,
  CombinedSearch,
  AuthResponse,
  AuthTokens,
  FaceStatus,
  Memory,
  Page,
  Person,
  PersonMergeSuggestion,
  SearchHit,
  SearchStatus,
  ServerInfo,
  ServerSettingValue,
  ServerSettingsResponse,
  DuplicatesResponse,
  CopiesResponse,
  ActivityNotice,
  ActivityPage,
  AlbumInvite,
  InviteInfo,
  PhotoComment,
  PhotoSocial,
  ReactionSummary,
  StacksResponse,
  PeopleGroup,
  PlacePoint,
  ShareLink,
  UploadActivity,
  UploadActivityReport,
  User,
} from '../types';

/**
 * API client for the mobile app.
 *
 * Two storage tiers on purpose:
 *  - tokens go to SecureStore (Keychain / EncryptedSharedPreferences), because
 *    a refresh token is a 60-day credential for someone's entire photo library;
 *  - the server URL goes to AsyncStorage, because the background upload task
 *    needs it and SecureStore is not reliably readable from a background task
 *    on a locked iOS device.
 */

const SERVER_URL_KEY = 'platen.serverUrl';
const ACCESS_TOKEN_KEY = 'platen.accessToken';
const REFRESH_TOKEN_KEY = 'platen.refreshToken';
const EXPIRES_AT_KEY = 'platen.expiresAt';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** The server's machine-readable error, e.g. "two_factor_required". */
    public code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// --- server URL -------------------------------------------------------------

let cachedServerUrl: string | null = null;

export { normaliseServerUrl };

export async function getServerUrl(): Promise<string | null> {
  if (cachedServerUrl) return cachedServerUrl;
  cachedServerUrl = await AsyncStorage.getItem(SERVER_URL_KEY);
  return cachedServerUrl;
}

export async function setServerUrl(url: string): Promise<void> {
  cachedServerUrl = normaliseServerUrl(url);
  await AsyncStorage.setItem(SERVER_URL_KEY, cachedServerUrl);
}

// --- tokens -----------------------------------------------------------------

async function readTokens(): Promise<{ access: string; refresh: string; expiresAt: number } | null> {
  const [access, refresh, expiresAt] = await Promise.all([
    SecureStore.getItemAsync(ACCESS_TOKEN_KEY),
    SecureStore.getItemAsync(REFRESH_TOKEN_KEY),
    SecureStore.getItemAsync(EXPIRES_AT_KEY),
  ]);
  if (!access || !refresh) return null;
  return { access, refresh, expiresAt: Number(expiresAt ?? 0) };
}

async function writeTokens(tokens: AuthTokens | null): Promise<void> {
  if (!tokens) {
    await Promise.all([
      SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
      SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
      SecureStore.deleteItemAsync(EXPIRES_AT_KEY),
    ]);
    return;
  }
  // Refresh a minute early so an in-flight upload never dies on a 401.
  const expiresAt = Date.now() + (tokens.expiresIn - 60) * 1000;
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_TOKEN_KEY, tokens.accessToken),
    SecureStore.setItemAsync(REFRESH_TOKEN_KEY, tokens.refreshToken),
    SecureStore.setItemAsync(EXPIRES_AT_KEY, String(expiresAt)),
  ]);
}

export async function isSignedIn(): Promise<boolean> {
  return (await readTokens()) !== null;
}

let refreshInFlight: Promise<string | null> | null = null;

/** Single-flight refresh: a screenful of thumbnails must not rotate the token
 *  a dozen times in parallel, since rotation invalidates the previous one. */
async function refreshTokens(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const tokens = await readTokens();
      const base = await getServerUrl();
      if (!tokens || !base) return null;

      const response = await fetch(`${base}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: tokens.refresh }),
      });

      if (!response.ok) {
        // Only clear on an explicit rejection. A 5xx or a captive-portal
        // response should not sign someone out of their own server.
        if (response.status === 401 || response.status === 403) {
          // The server honours a refresh token exactly once. If the backup
          // task's runtime rotated it a moment earlier, its new pair is
          // already stored, and is the one to use.
          const current = await readTokens();
          if (current && current.refresh !== tokens.refresh) return current.access;
          await writeTokens(null);
        }
        return null;
      }

      const next = (await response.json()) as AuthTokens;
      await writeTokens(next);
      return next.accessToken;
    } catch {
      return null; // offline; keep the session for when the network returns
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

/** A valid access token, refreshed if needed. Used by the upload task too. */
export async function getAccessToken(): Promise<string | null> {
  const tokens = await readTokens();
  if (!tokens) return null;
  if (tokens.expiresAt > Date.now()) return tokens.access;
  return refreshTokens();
}

// --- request ----------------------------------------------------------------

/** What a right password is answered with. */
interface Unlocked {
  token: string;
  expiresIn: number;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  anonymous?: boolean;
  raw?: boolean;
  /** Overrides the stored server URL, for validating one before signing in. */
  baseUrl?: string;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const base = options.baseUrl ?? (await getServerUrl());
  if (!base) throw new ApiError(0, 'No server configured. Add your server address first.');

  const send = async (token: string | null): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (token && !options.anonymous) headers.Authorization = `Bearer ${token}`;
    if (!options.anonymous) Object.assign(headers, unlockHeaders());
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';

    // A hung request on a flaky home network should fail fast, not hang the UI.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      return await fetch(`${base}/api${path}`, {
        method: options.method ?? 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  };

  let response: Response;
  try {
    response = await send(options.anonymous ? null : await getAccessToken());
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      throw new ApiError(0, 'The server took too long to respond. Is it reachable from this network?');
    }
    throw new ApiError(0, 'Could not reach the server. Check the address and your connection.');
  }

  if (response.status === 401 && !options.anonymous) {
    const token = await refreshTokens();
    if (token) response = await send(token);
  }

  // The password was changed since, or the hour is over: ask again.
  if (response.status === 423) relockAll();

  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    let code: string | undefined;
    try {
      const body = (await response.json()) as { message?: string; error?: string };
      message = body.message ?? message;
      code = body.error;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(response.status, message, code);
  }

  if (options.raw || response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

// --- media URLs -------------------------------------------------------------

/**
 * expo-image cannot attach an Authorization header, so media URLs carry the
 * token as a query parameter. The server accepts it only on GET media routes.
 */
export async function mediaUrl(path: string): Promise<string> {
  const [base, token] = await Promise.all([getServerUrl(), getAccessToken()]);
  if (!base) return '';
  return `${base}/api${path}${token ? `?token=${encodeURIComponent(token)}${unlockQuery()}` : ''}`;
}

export const thumbnailUrl = (id: string) => mediaUrl(`/assets/${id}/thumbnail`);
export const faceThumbnailUrl = (faceId: string) => mediaUrl(`/people/faces/${faceId}/thumbnail`);
export const previewUrl = (id: string) => mediaUrl(`/assets/${id}/preview`);
export const originalUrl = (id: string) => mediaUrl(`/assets/${id}/original`);

// --- endpoints --------------------------------------------------------------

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
  /** Validates a URL before we ask for credentials — a far better error than
   *  "login failed" when someone typos the address. */
  serverInfo: (baseUrl?: string) =>
    request<ServerInfo>('/server/info', { anonymous: true, baseUrl }),

  /** `code`: the authenticator or recovery code, for accounts with two-step sign-in. */
  async login(email: string, password: string, deviceName: string, code?: string): Promise<User> {
    const result = await request<AuthResponse>('/auth/login', {
      method: 'POST',
      anonymous: true,
      body: { email, password, deviceName, code: code || undefined },
    });
    await writeTokens(result);
    return result.user;
  },

  /** `inviteToken`: an invitation to a shared album, which also lets someone sign up while sign-ups are off. */
  async register(email: string, password: string, name: string, deviceName: string, inviteToken?: string): Promise<User> {
    const result = await request<AuthResponse>('/auth/register', {
      method: 'POST',
      anonymous: true,
      body: { email, password, name, deviceName, inviteToken },
    });
    await writeTokens(result);
    return result.user;
  },

  async logout(): Promise<void> {
    const tokens = await readTokens();
    if (tokens) {
      await request<void>('/auth/logout', {
        method: 'POST',
        body: { refreshToken: tokens.refresh },
        raw: true,
      }).catch(() => {});
    }
    await writeTokens(null);
  },

  me: () => request<User>('/auth/me'),
  saveTheme: (theme: string) => request<User>('/auth/me', { method: 'PATCH', body: { theme } }),

  // Rows are virtualised, so a big page costs little to render, and it gives
  // the grid's scrollbar more of the library to span before loading more.
  timeline: (cursor?: string, limit = 300) =>
    request<Page<Asset>>(`/assets?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),

  /** Photos per day across the whole timeline, newest first: the grid sizes itself from it while loading. */
  timelineBuckets: () => request<{ date: string; count: number }[]>('/assets/timeline/buckets'),

  favorites: (cursor?: string) =>
    request<Page<Asset>>(`/assets?favorite=true&limit=60${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),

  asset: (id: string) => request<Asset>(`/assets/${id}`),
  /** Photos that look nearly the same, grouped. */
  duplicates: () => request<DuplicatesResponse>('/assets/duplicates'),
  /** Lookalikes to show in Photos as one photo each. */
  stacks: () => request<StacksResponse>('/assets/stacks'),
  /** Takes photos out of their stacks for good. */
  unstack: (ids: string[]) => request<{ unstacked: number }>('/assets/stacks/unstack', { method: 'POST', body: { ids } }),
  /** The same picture saved in more than one file, grouped, the one to keep first. */
  copies: () => request<CopiesResponse>('/assets/copies'),
  /** Hands each copy's albums and favourite to the one kept, before the copies are deleted. */
  mergeCopies: (groups: { keep: string; remove: string[] }[]) =>
    request<{ merged: number }>('/assets/copies/merge', { method: 'POST', body: { groups } }),
  /** Every located photo, for the map. */
  places: () => request<PlacePoint[]>('/assets/places'),
  /** Chosen photos by id, at most 2000 at a time. */
  lookupAssets: (ids: string[]) => request<Asset[]>('/assets/lookup', { method: 'POST', body: { ids } }),

  updateAsset: (id: string, body: { isFavorite?: boolean }) =>
    request<Asset>(`/assets/${id}`, { method: 'PATCH', body }),

  deleteAssets: (ids: string[]) =>
    request<void>('/assets/delete', { method: 'POST', body: { ids }, raw: true }),

  /**
   * Today's date in earlier years. The date is the phone's, not the server's —
   * a NAS in UTC and a phone in Chicago disagree about what day it is for six
   * hours out of every twenty-four, and being a day out is the whole bug on a
   * feature whose premise is "today".
   */
  memories: () => {
    const now = new Date();
    return request<Memory[]>(`/assets/memories?month=${now.getMonth() + 1}&day=${now.getDate()}`);
  },

  albums: () => request<Album[]>('/albums'),
  albumAssets: (id: string) => request<Page<Asset>>(`/albums/${id}/assets`),

  archived: (cursor?: string) =>
    request<Page<Asset>>(
      `/assets?archived=true&limit=60${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    ),

  trashed: (cursor?: string) =>
    request<Page<Asset>>(
      `/assets?trashed=true&limit=60${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    ),

  restoreAssets: (ids: string[]) =>
    request<void>('/assets/restore', { method: 'POST', body: { ids }, raw: true }),

  // --- search ---
  searchStatus: () => request<SearchStatus>('/search/status'),
  /** People, dates and content at once. Servers from before it answer 404. */
  searchCombined: (query: string, literal: string[]) =>
    request<CombinedSearch>('/search/combined', {
      method: 'POST',
      body: { query, literal, today: localDay(new Date()) },
    }),
  search: (query: string) => request<SearchHit[]>('/search', { method: 'POST', body: { query } }),
  searchMetadata: (query: string) =>
    request<Asset[]>(`/search/metadata?q=${encodeURIComponent(query)}`),

  // --- people ---
  faceStatus: () => request<FaceStatus>('/people/status'),
  people: () => request<Person[]>('/people'),
  person: (id: string) => request<Person>(`/people/${id}`),
  personSuggestions: () => request<PersonMergeSuggestion[]>('/people/suggestions'),
  dismissPersonSuggestion: (a: string, b: string) =>
    request<void>('/people/suggestions/dismiss', { method: 'POST', body: { personIds: [a, b] }, raw: true }),
  mergePeople: (id: string, personIds: string[]) =>
    request<{ merged: number }>(`/people/${id}/merge`, { method: 'POST', body: { personIds } }),
  personAssets: (id: string) => request<Page<Asset>>(`/people/${id}/assets`),

  groups: () => request<PeopleGroup[]>('/groups'),
  group: (id: string) => request<PeopleGroup>(`/groups/${id}`),
  groupAssets: (id: string) => request<Page<Asset>>(`/groups/${id}/assets`),
  createGroup: (body: { name: string; personIds: string[]; matchAll?: boolean }) =>
    request<PeopleGroup>('/groups', { method: 'POST', body }),
  updateGroup: (id: string, body: { name?: string; personIds?: string[]; matchAll?: boolean }) =>
    request<PeopleGroup>(`/groups/${id}`, { method: 'PATCH', body }),
  deleteGroup: (id: string) => request<void>(`/groups/${id}`, { method: 'DELETE', raw: true }),
  updatePerson: (id: string, body: { name?: string | null }) =>
    request<Person>(`/people/${id}`, { method: 'PATCH', body }),

  // --- albums ---
  album: (id: string) => request<Album>(`/albums/${id}`),
  createAlbum: (name: string, assetIds?: string[]) =>
    request<Album>('/albums', { method: 'POST', body: { name, assetIds } }),
  /** `caption`: said with the photos, shown with them in a shared album's feed. */
  addToAlbum: (id: string, assetIds: string[], caption?: string) =>
    request<{ added: number }>(`/albums/${id}/assets`, {
      method: 'POST',
      body: { assetIds, caption: caption?.trim() || undefined },
    }),

  // --- shared albums ---
  createInvite: (albumId: string, canEdit = true) =>
    request<AlbumInvite>(`/albums/${albumId}/invites`, { method: 'POST', body: { canEdit } }),
  /** An invitation, before accepting it; on another server than the one signed in to, give its address. */
  inviteInfo: (token: string, baseUrl?: string) =>
    request<InviteInfo>(`/invites/${encodeURIComponent(token)}`, { anonymous: true, baseUrl }),
  acceptInvite: (token: string) =>
    request<{ albumId: string }>(`/invites/${encodeURIComponent(token)}/accept`, { method: 'POST', body: {} }),
  /** Takes someone out of an album; your own id leaves it. */
  removeMember: (albumId: string, userId: string) =>
    request<void>(`/albums/${albumId}/share/${userId}`, { method: 'DELETE', raw: true }),
  albumActivity: (albumId: string, before?: string) =>
    request<ActivityPage>(`/albums/${albumId}/activity${before ? `?before=${encodeURIComponent(before)}` : ''}`),
  comment: (albumId: string, body: string, assetId?: string) =>
    request<PhotoComment>(`/albums/${albumId}/comments`, { method: 'POST', body: { body, assetId } }),
  deleteComment: (albumId: string, commentId: string) =>
    request<void>(`/albums/${albumId}/comments/${commentId}`, { method: 'DELETE', raw: true }),
  photoSocial: (albumId: string, assetId: string) =>
    request<PhotoSocial>(`/albums/${albumId}/assets/${assetId}/social`),
  react: (albumId: string, assetId: string, emoji: string | null) =>
    request<ReactionSummary[]>(`/albums/${albumId}/assets/${assetId}/reaction`, { method: 'PUT', body: { emoji } }),

  // --- notifications ---
  registerPushToken: (token: string, platform: 'android' | 'ios') =>
    request<void>('/notifications/token', { method: 'POST', body: { token, platform }, raw: true }),
  unregisterPushToken: (token: string) =>
    request<void>('/notifications/token', { method: 'DELETE', body: { token }, raw: true }),
  sharedActivity: (since: string) =>
    request<ActivityNotice[]>(`/notifications/activity?since=${encodeURIComponent(since)}`),
  removeFromAlbum: (id: string, assetIds: string[]) =>
    request<void>(`/albums/${id}/assets`, { method: 'DELETE', body: { assetIds }, raw: true }),
  renameAlbum: (id: string, name: string) => request<Album>(`/albums/${id}`, { method: 'PATCH', body: { name } }),
  /** `pin`: asked for again when the album is locked. */
  deleteAlbum: (id: string, pin?: string) =>
    request<void>(`/albums/${id}`, { method: 'DELETE', ...(pin ? { body: { pin } } : {}), raw: true }),

  // --- locks (see unlocks.ts) ---
  unlockAlbum: (id: string, password: string) =>
    request<Unlocked>(`/albums/${id}/unlock`, { method: 'POST', body: { password } }),
  /** Whether you have a PIN for the albums you lock, and its length. */
  albumPin: () => request<AlbumPin>('/albums/pin'),
  /** Changes it, for every album you have locked. */
  changeAlbumPin: (pin: string, proof: { currentPin?: string; accountPassword?: string }) =>
    request<void>('/albums/pin', { method: 'PUT', body: { pin, ...proof }, raw: true }),
  /** Locks an album with your PIN; `pin` chooses it, the first time. */
  lockAlbum: (id: string, pin?: string) => request<Unlocked>(`/albums/${id}/lock`, { method: 'PUT', body: { pin } }),
  unlockAlbumForGood: (id: string, accountPassword?: string) =>
    request<void>(`/albums/${id}/lock`, { method: 'DELETE', body: { accountPassword }, raw: true }),
  hideAlbumCover: (id: string, coverHidden: boolean) =>
    request<Album>(`/albums/${id}`, { method: 'PATCH', body: { coverHidden } }),
  unlockSecure: (password: string) => request<Unlocked>('/secure/unlock', { method: 'POST', body: { password } }),
  securePhotos: (trashed: boolean) => request<Page<Asset>>(`/secure${trashed ? '?trashed=true' : ''}`),
  addToSecure: (ids: string[]) => moveSecure('/secure/add', ids),
  removeFromSecure: (ids: string[]) => moveSecure('/secure/remove', ids),
  deleteForever: (ids: string[]) =>
    request<void>('/assets/delete', { method: 'POST', body: { ids, permanent: true }, raw: true }),

  // --- phone albums mirrored as Platen albums ---
  /** Brings the Platen album mirroring one phone album in step with it (makes it if need be). */
  mirrorAlbum: (body: {
    deviceId: string;
    sourceId: string;
    name: string;
    assetIds: string[];
    previousSourceId?: string;
    /** An album of the person's that this phone album fed before: it becomes the mirror. */
    albumId?: string;
    allowEmpty?: boolean;
  }) => request<AlbumMirrorResult>('/albums/mirrors', { method: 'PUT', body }),
  /**
   * The phone album is gone, or (`keep`) the person stopped mirroring it. The
   * server deletes the Platen album only if nobody else has a stake in it.
   */
  unmirrorAlbum: (deviceId: string, sourceId: string, keep = false) =>
    request<{ deleted: boolean; albumId: string | null }>(
      `/albums/mirrors?deviceId=${encodeURIComponent(deviceId)}&sourceId=${encodeURIComponent(sourceId)}${keep ? '&keep=true' : ''}`,
      { method: 'DELETE' },
    ),

  shareLinks: () => request<ShareLink[]>('/shares'),
  createShareLink: (body: { albumId?: string; assetId?: string }) =>
    request<ShareLink>('/shares', { method: 'POST', body }),

  /** The signed-in person's library totals. */
  libraryStats: () =>
    request<{ photos: number; videos: number; usageBytes: number }>('/server/stats'),

  // --- server settings (admin) ---
  serverSettings: () => request<ServerSettingsResponse>('/server/settings'),
  updateServerSettings: (values: Record<string, ServerSettingValue | null>) =>
    request<ServerSettingsResponse>('/server/settings', { method: 'PATCH', body: { values } }),

  // --- uploads under way on the person's devices ---
  uploadActivity: () => request<UploadActivity[]>('/uploads'),
  reportUpload: (deviceId: string, report: UploadActivityReport) =>
    request<UploadActivity[]>(`/uploads/${encodeURIComponent(deviceId)}`, { method: 'PUT', body: report }),
  forgetUpload: (deviceId: string) => request<void>(`/uploads/${encodeURIComponent(deviceId)}`, { method: 'DELETE' }),

  /** Which of these checksums does the server already have? */
  checkUploads: (checksums: string[]) =>
    request<{ existing: Record<string, string> }>('/assets/check', {
      method: 'POST',
      body: { checksums },
    }),
};
