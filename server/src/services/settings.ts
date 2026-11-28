import type {
  FixedServerSetting,
  ServerSetting,
  ServerSettingValue,
  ServerSettingsResponse,
} from '@platen/shared';
import { z, type ZodTypeAny } from 'zod';
import { config, containerConfig, schema, type Config } from '../config.js';
import { sql } from '../db/index.js';
import { enqueueMany } from '../jobs/queue.js';
import { badRequest } from '../lib/errors.js';
import { closeCache, initCache } from './cache.js';
import { warmUpFaces } from './faces.js';
import { warmUp } from './ml.js';

/**
 * Settings an admin can change from the web or mobile UI.
 *
 * Every one is also an environment variable, and a saved value behaves exactly
 * as if the container had been started with that variable: it is stored in the
 * same string form and validated by the same schema in config.ts, so the rules
 * live in one place. What is deliberately absent is anything the server needs
 * before it can reach the database (DATABASE_URL, JWT_SECRET), anything Docker
 * owns (ports, path mappings, PUID/PGID), and NODE_ENV.
 */

type Key = keyof Config;
type Log = (message: string) => void;

interface Definition {
  key: Key;
  label: string;
  description: string;
  group: string;
  restartRequired?: boolean;
  scale?: number;
  unit?: string;
  placeholder?: string;
  /** Strings only: whether an empty value is meaningful (it turns Redis off). */
  allowEmpty?: boolean;
  /** Extra checks beyond the env schema. Returns an error message or null. */
  validate?: (value: string) => string | null;
  /** Runs after a live change has been written into `config`. */
  apply?: (next: ServerSettingValue, log: Log) => Promise<void> | void;
}

const GIB = 1024 * 1024 * 1024;

const DEFINITIONS: Definition[] = [
  // --- General ---------------------------------------------------------------
  {
    key: 'PUBLIC_URL',
    group: 'General',
    label: 'Public URL',
    description:
      'The address your phone and browser use to reach this server. Shown in the startup log.',
    placeholder: 'http://tower.local:2283',
  },
  {
    key: 'ALLOW_REGISTRATION',
    group: 'General',
    label: 'Allow sign-ups',
    description:
      'Let anyone who can reach the server create an account. Leave off and add people below instead.',
  },
  {
    key: 'TRASH_RETENTION_DAYS',
    group: 'General',
    label: 'Keep deleted items for',
    description: 'How long deleted photos stay recoverable in the trash before the files are removed.',
    unit: 'days',
  },
  {
    key: 'MAX_UPLOAD_BYTES',
    group: 'General',
    label: 'Largest upload',
    description: 'Files bigger than this are refused. The default covers long 4K video.',
    scale: GIB,
    unit: 'GiB',
  },

  // --- Search and people -------------------------------------------------------
  {
    key: 'ENABLE_ML',
    group: 'Search and people',
    label: 'Natural-language search',
    description:
      'Search photos by describing them. Downloads a ~250 MB model and indexes every photo; turn off on low-power hardware.',
    apply: async (next, log) => {
      void warmUp(log);
      if (next === true) {
        // Photos uploaded while search was off have no embedding yet.
        const missing = await sql<{ id: string }[]>`
          SELECT a.id FROM assets a
          WHERE a.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM asset_embeddings e WHERE e.asset_id = a.id)
        `;
        await enqueueMany('embedding', missing.map((row) => row.id));
      }
    },
  },
  {
    key: 'ML_MODEL',
    group: 'Search and people',
    label: 'Search model',
    description:
      'The CLIP model used for search. Must produce 512-dimension embeddings (a ViT-B/32 model). After changing it, rebuild the search index.',
    restartRequired: true,
    placeholder: 'Xenova/clip-vit-base-patch32',
  },
  {
    key: 'ENABLE_FACES',
    group: 'Search and people',
    label: 'Face grouping',
    description:
      'Find faces and group them into people. Another ~190 MB of models and noticeably more CPU per photo.',
    apply: async (next, log) => {
      void warmUpFaces(log);
      if (next === true) {
        const unscanned = await sql<{ id: string }[]>`
          SELECT id FROM assets
          WHERE deleted_at IS NULL AND type = 'image' AND faces_scanned_at IS NULL
        `;
        await enqueueMany('face-detect', unscanned.map((row) => row.id));
      }
    },
  },
  {
    key: 'FACE_MIN_SCORE',
    group: 'Search and people',
    label: 'Face detection confidence',
    description:
      'How sure the detector must be that something is a face. Below about 0.7 it starts finding faces in wheels and wallpaper.',
  },
  {
    key: 'FACE_MATCH_THRESHOLD',
    group: 'Search and people',
    label: 'Same-person similarity',
    description:
      'How alike two faces must be to count as one person. Higher means fewer wrong merges but more duplicate people.',
  },
  {
    key: 'FACE_MIN_CLUSTER_SIZE',
    group: 'Search and people',
    label: 'Faces before a person appears',
    description: 'A person is listed once this many photos of them have been found.',
    unit: 'faces',
  },
  {
    key: 'FACE_MIN_SIZE_PX',
    group: 'Search and people',
    label: 'Smallest face',
    description: 'Faces smaller than this on the preview are treated as background and ignored.',
    unit: 'px',
  },

  // --- Background work ---------------------------------------------------------
  {
    key: 'JOB_CONCURRENCY',
    group: 'Background work',
    label: 'Parallel jobs',
    description:
      'How many thumbnails, embeddings or face scans run at once. Roughly one per CPU core you are willing to give Platen.',
  },
  {
    key: 'EXTERNAL_SCAN_INTERVAL_MINUTES',
    group: 'Background work',
    label: 'Re-scan external libraries every',
    description: 'How often external libraries are checked for new or removed files.',
    unit: 'minutes',
  },

  // --- Cache ---------------------------------------------------------------------
  {
    key: 'REDIS_URL',
    group: 'Thumbnail cache',
    label: 'Redis URL',
    description:
      'Optional thumbnail cache, e.g. redis://platen-redis:6379. Holds only regenerable thumbnails. Leave blank to serve everything from disk.',
    placeholder: 'redis://platen-redis:6379',
    allowEmpty: true,
    validate: (value) =>
      value === '' || /^rediss?:\/\//.test(value) ? null : 'must start with redis:// or rediss://',
    apply: async (_next, log) => {
      await closeCache();
      await initCache(log);
    },
  },
  {
    key: 'REDIS_TTL_SECONDS',
    group: 'Thumbnail cache',
    label: 'Keep cached thumbnails for',
    description: 'Older entries are dropped. Redis also evicts the coldest ones when it runs out of memory.',
    scale: 3600,
    unit: 'hours',
  },
  {
    key: 'REDIS_MAX_VALUE_BYTES',
    group: 'Thumbnail cache',
    label: 'Largest cached item',
    description: 'Anything bigger is served from disk, so one large preview cannot stall Redis for everyone.',
    scale: 1024,
    unit: 'KiB',
  },

  // --- Network ---------------------------------------------------------------------
  {
    key: 'TRUST_PROXY',
    group: 'Network',
    label: 'Trusted proxies',
    description:
      'Which addresses may report the real client IP in X-Forwarded-For. The default trusts a reverse proxy on the LAN. Use true only if every request comes through a proxy you control.',
    restartRequired: true,
    placeholder: 'loopback,linklocal,uniquelocal',
  },
];

const byKey = new Map<string, Definition>(DEFINITIONS.map((d) => [d.key, d]));

/** Raw strings saved from the UI, by key. Mirrors the server_settings table. */
const stored = new Map<string, string>();

function fieldSchema(key: Key): ZodTypeAny {
  return (schema.shape as Record<string, ZodTypeAny>)[key]!;
}

function typeOf(def: Definition): ServerSetting['type'] {
  const value = containerConfig[def.key];
  return typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'number' : 'string';
}

/** Bounds read straight from the env schema, so the UI cannot drift from it. */
function numberBounds(key: Key): { min?: number; max?: number; integer?: boolean } {
  let field = fieldSchema(key);
  if (field instanceof z.ZodDefault) field = field.removeDefault();
  if (!(field instanceof z.ZodNumber)) return {};
  return {
    min: field.minValue ?? undefined,
    max: field.maxValue ?? undefined,
    integer: field.isInt,
  };
}

type Parsed = { ok: true; value: ServerSettingValue } | { ok: false; error: string };

function parse(def: Definition, raw: string): Parsed {
  if (typeOf(def) === 'string' && raw.trim() === '' && !def.allowEmpty) {
    return { ok: false, error: 'cannot be empty' };
  }
  const extra = def.validate?.(raw);
  if (extra) return { ok: false, error: extra };

  const result = fieldSchema(def.key).safeParse(raw);
  if (!result.success) {
    return { ok: false, error: result.error.issues[0]?.message ?? 'is not valid' };
  }
  return { ok: true, value: result.data as ServerSettingValue };
}

function write(key: Key, value: ServerSettingValue): void {
  (config as Record<string, unknown>)[key] = value;
}

/** What the server will use from the next restart on. */
function desired(def: Definition): ServerSettingValue {
  const raw = stored.get(def.key);
  if (raw !== undefined) {
    const parsed = parse(def, raw);
    if (parsed.ok) return parsed.value;
  }
  return containerConfig[def.key] as ServerSettingValue;
}

/**
 * Applies everything saved from the UI on top of the environment.
 *
 * Runs at boot, before the HTTP server is built, so the settings that only take
 * effect on a restart (trusted proxies, the search model) are in place for the
 * code that reads them once. A saved value that no longer validates — say a
 * bound was tightened in an upgrade — is skipped with a warning rather than
 * stopping the server.
 */
export async function loadStoredSettings(log: Log): Promise<void> {
  const rows = await sql<{ key: string; value: string }[]>`SELECT key, value FROM server_settings`;
  stored.clear();

  for (const row of rows) {
    const def = byKey.get(row.key);
    if (!def) continue;

    const parsed = parse(def, row.value);
    if (!parsed.ok) {
      log(`Ignoring saved setting ${row.key}="${row.value}": ${parsed.error}.`);
      continue;
    }
    stored.set(row.key, row.value);
    write(def.key, parsed.value);
  }

  if (stored.size > 0) {
    log(`Applied ${stored.size} setting(s) saved from the settings screen.`);
  }
}

export function listSettings(): ServerSettingsResponse {
  const settings: ServerSetting[] = DEFINITIONS.map((def) => {
    const type = typeOf(def);
    const value = desired(def);
    return {
      key: def.key,
      label: def.label,
      description: def.description,
      group: def.group,
      type,
      value,
      containerValue: containerConfig[def.key] as ServerSettingValue,
      overridden: stored.has(def.key),
      restartRequired: def.restartRequired === true,
      pendingRestart: def.restartRequired === true && value !== config[def.key],
      ...(type === 'number' ? numberBounds(def.key) : {}),
      ...(def.scale ? { scale: def.scale } : {}),
      ...(def.unit ? { unit: def.unit } : {}),
      ...(def.placeholder ? { placeholder: def.placeholder } : {}),
    };
  });

  return { settings, fixed: fixedSettings() };
}

/**
 * Validates every value before saving any, so one bad field rejects the whole
 * save instead of leaving half of it applied.
 *
 * A value equal to the container's is stored as "no override": pinning it
 * would make a later change to the environment silently do nothing.
 */
export async function updateSettings(
  values: Record<string, ServerSettingValue | null>,
  userId: string,
  log: Log,
): Promise<ServerSettingsResponse> {
  const changes: { def: Definition; raw: string | null; value: ServerSettingValue }[] = [];

  for (const [key, input] of Object.entries(values)) {
    const def = byKey.get(key);
    if (!def) throw badRequest(`${key} cannot be changed from here.`);

    const containerValue = containerConfig[def.key] as ServerSettingValue;
    if (input === null) {
      changes.push({ def, raw: null, value: containerValue });
      continue;
    }

    const type = typeOf(def);
    if (typeof input !== type) throw badRequest(`${def.label} must be a ${type}.`);

    const raw = typeof input === 'string' ? input.trim() : String(input);
    const parsed = parse(def, raw);
    if (!parsed.ok) throw badRequest(`${def.label} ${parsed.error}.`);

    const same = parsed.value === containerValue;
    changes.push({ def, raw: same ? null : raw, value: parsed.value });
  }

  await sql.begin(async (tx) => {
    for (const { def, raw } of changes) {
      if (raw === null) {
        await tx`DELETE FROM server_settings WHERE key = ${def.key}`;
      } else {
        await tx`
          INSERT INTO server_settings (key, value, updated_by)
          VALUES (${def.key}, ${raw}, ${userId})
          ON CONFLICT (key) DO UPDATE SET
            value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
        `;
      }
    }
  });

  for (const { def, raw, value } of changes) {
    if (raw === null) stored.delete(def.key);
    else stored.set(def.key, raw);

    if (def.restartRequired) continue;

    const previous = config[def.key];
    write(def.key, value);
    if (previous !== value && def.apply) {
      // The change is saved and live either way; a hook that fails (Redis
      // unreachable, say) is logged rather than reported as a failed save.
      try {
        await def.apply(value, log);
      } catch (err) {
        log(`Applying ${def.key} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  return listSettings();
}

/** A database URL without its password. */
function describeDatabase(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.username ? `${parsed.username}@` : ''}${parsed.host}${parsed.pathname}`;
  } catch {
    return 'Set';
  }
}

function fixedSettings(): FixedServerSetting[] {
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  const mapping = 'Change the path mapping on the container (Unraid template or compose file).';

  return [
    {
      key: 'PORT',
      label: 'Container port',
      value: String(config.PORT),
      description: 'Platen listens here inside the container. Change the host port on the container itself.',
    },
    { key: 'LIBRARY_PATH', label: 'Library', value: config.LIBRARY_PATH, description: mapping },
    { key: 'THUMBS_PATH', label: 'Thumbnails', value: config.THUMBS_PATH, description: mapping },
    { key: 'UPLOAD_TMP_PATH', label: 'Upload temp', value: config.UPLOAD_TMP_PATH, description: mapping },
    { key: 'EXTERNAL_ROOT', label: 'External libraries', value: config.EXTERNAL_ROOT, description: mapping },
    {
      key: 'DATABASE_URL',
      label: 'Database',
      value: describeDatabase(config.DATABASE_URL),
      description: 'Needed before settings can be read, so it can only be set on the container.',
    },
    {
      key: 'JWT_SECRET',
      label: 'Sign-in secret',
      value: 'Set (hidden)',
      description: 'Signs login tokens. Changing it on the container signs everyone out.',
    },
    ...(uid !== undefined && gid !== undefined
      ? [
          {
            key: 'PUID',
            label: 'Runs as (PUID:PGID)',
            value: `${uid}:${gid}`,
            description: 'The owner of every file Platen writes. Set PUID and PGID on the container.',
          },
        ]
      : []),
  ];
}
