import { z } from 'zod';

/**
 * Environment is parsed once, at boot, and fails loudly. A photo server that
 * starts with a bad LIBRARY_PATH and only notices on the first upload is a
 * server that loses photos.
 */
export const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),

  PUBLIC_URL: z.string().url().default('http://localhost:3000'),

  /**
   * Which peers may set X-Forwarded-For. `true` trusts everyone, `false`
   * no one, a number that many hops, anything else a comma-separated list of
   * addresses, CIDRs or the presets loopback / linklocal / uniquelocal.
   *
   * The default covers a reverse proxy on the same host or LAN while ignoring
   * the header from anyone reaching the server directly, who could otherwise
   * claim a fresh IP on every request and walk past the rate limits.
   */
  TRUST_PROXY: z.string().default('loopback,linklocal,uniquelocal'),

  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters. Generate one with: openssl rand -hex 32'),

  DATABASE_URL: z.string().min(1),

  LIBRARY_PATH: z.string().default('/data/library'),
  THUMBS_PATH: z.string().default('/data/thumbs'),
  UPLOAD_TMP_PATH: z.string().default('/data/tmp'),

  ALLOW_REGISTRATION: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  JOB_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(3),

  /**
   * Notifications on phones when someone adds to or comments in a shared
   * album. They travel through Expo's push service (and Google's or Apple's),
   * so the album name and what was said leave the server; off keeps them in.
   */
  PUSH_NOTIFICATIONS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),

  ENABLE_ML: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  ML_MODEL: z.string().default('Xenova/clip-vit-base-patch32'),

  /**
   * Face detection and people grouping. Off by default: it is a further
   * ~190 MB of models and materially more CPU per photo than search alone,
   * and plenty of people want a backup target without any of it.
   */
  ENABLE_FACES: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  /**
   * Detector confidence floor.
   *
   * 0.7 rather than the model's usual 0.5: on a real library the 0.5-0.7 band
   * is where texture that merely resembles a face lives — a motorcycle wheel
   * scored 0.61 during testing, while genuine faces sat above 0.9. In a photo
   * app a false person is much more irritating than a missed one, since it
   * shows up as a stranger you have to hunt down and hide.
   */
  FACE_MIN_SCORE: z.coerce.number().min(0.1).max(0.99).default(0.7),

  /**
   * Cosine similarity above which two faces are treated as the same person.
   * Higher is stricter: fewer wrong merges, more duplicate people.
   */
  FACE_MATCH_THRESHOLD: z.coerce.number().min(0.1).max(0.95).default(0.38),

  /** A person needs this many faces before appearing in the UI. */
  FACE_MIN_CLUSTER_SIZE: z.coerce.number().int().min(1).default(2),

  /** Faces smaller than this (pixels on the preview) are ignored as background. */
  FACE_MIN_SIZE_PX: z.coerce.number().int().min(10).default(40),

  /**
   * Root that every external library must sit under.
   *
   * External libraries are admin-configured absolute paths, so without a fixed
   * root a typo — or a malicious admin — could index /etc. Mount the shares you
   * want to expose beneath this single path and nothing else is reachable.
   */
  EXTERNAL_ROOT: z.string().default('/data/external'),

  /** How often an enabled external library is re-scanned, in minutes. */
  EXTERNAL_SCAN_INTERVAL_MINUTES: z.coerce.number().int().min(5).default(360),

  /**
   * Optional Redis cache for thumbnails.
   *
   * Empty means no Redis at all and everything is served from disk, which is
   * the default two-container setup. Redis here is strictly a cache: it holds
   * only regenerable derivatives, never originals and never the database, so
   * losing it costs a little speed and nothing else.
   */
  REDIS_URL: z.string().default(''),

  /** How long a cached thumbnail lives. LRU eviction handles memory pressure. */
  REDIS_TTL_SECONDS: z.coerce.number().int().min(60).default(7 * 24 * 3600),

  /**
   * Values above this are served straight from disk instead.
   *
   * Redis is single-threaded: a multi-megabyte value blocks every other client
   * while it is serialised. Thumbnails are tens of kilobytes, previews can be
   * hundreds, and originals are the wrong thing to put in RAM entirely.
   */
  REDIS_MAX_VALUE_BYTES: z.coerce.number().int().positive().default(512 * 1024),

  /**
   * Where the platen-db-backup container's dumps are mapped, read-only, so
   * Settings can show the last one. Platen never writes here.
   */
  DB_BACKUP_PATH: z.string().default('/data/db-backups'),

  /** Days a trashed asset survives before the purge job deletes the bytes. */
  TRASH_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),

  /** Hard ceiling on a single uploaded file. Default 8 GiB covers long 4K video. */
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(8 * 1024 * 1024 * 1024),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
    .join('\n');
  // eslint-disable-next-line no-console
  console.error(`\nPlaten cannot start — invalid configuration:\n${issues}\n`);
  process.exit(1);
}

/**
 * The running configuration. Mutable on purpose: settings an admin changes in
 * the web or mobile UI are written over these values (see services/settings),
 * and every reader looks them up at the moment it needs them.
 */
export const config = parsed.data;

export type Config = typeof config;

/**
 * What the container's environment, or the built-in default, says — before
 * any override saved from the UI. "Reset" in the settings screen returns a
 * value to this.
 */
export const containerConfig: Readonly<Config> = Object.freeze({ ...parsed.data });

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60; // 1 hour
export const REFRESH_TOKEN_TTL_DAYS = 60;

/** Longest edge, in pixels, of each derivative we generate. */
export const THUMB_SIZE = 320;
export const PREVIEW_SIZE = 1600;
