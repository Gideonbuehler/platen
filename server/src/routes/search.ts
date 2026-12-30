import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Asset, CombinedSearch, SearchHit } from '@platen/shared';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { badRequest, HttpError } from '../lib/errors.js';
import { assetColumnsWithExif, toAssetDto, type AssetRow } from '../lib/mappers.js';
import { auth, requireAuth } from '../middleware/auth.js';
import { combinedSearch, type QueryVectors } from '../services/combined-search.js';
import { embedText, getBaselineEmbedding, getMlStatus, toVectorLiteral } from '../services/ml.js';

/**
 * Minimum margin over the generic baseline. Empirically a real match clears
 * ~0.03 and an unrelated photo sits below ~0.01, so 0.02 is a reasonable
 * default. Lower it to cast a wider net.
 */
const DEFAULT_THRESHOLD = 0.02;
const DEFAULT_LIMIT = 80;

/** A phrase in the space the photos are in. Says plainly why when it cannot be. */
async function embedPhrase(phrase: string): Promise<QueryVectors> {
  if (!config.ENABLE_ML) {
    throw badRequest('Semantic search is disabled on this server (ENABLE_ML=false).');
  }
  if (getMlStatus().state === 'loading') {
    throw new HttpError(
      503,
      'model_loading',
      'The search model is still loading. This takes a few minutes the first time.',
    );
  }
  try {
    const [query, baseline] = await Promise.all([embedText(phrase), getBaselineEmbedding()]);
    return { query: toVectorLiteral(query), baseline: toVectorLiteral(baseline) };
  } catch (err) {
    // A model that cannot load is not an unexpected server fault; say so
    // plainly rather than returning an opaque 500.
    throw new HttpError(
      503,
      'model_unavailable',
      `Search is temporarily unavailable: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * Natural-language search over CLIP embeddings.
 *
 * `<=>` is pgvector's cosine *distance*, so similarity is 1 - distance. We
 * filter on distance rather than similarity because only the former can use
 * the HNSW index.
 */
async function searchContent(userId: string, query: string, threshold: number, limit: number): Promise<SearchHit[]> {
  const vectors = await embedPhrase(query);
  // Rank on the query distance so the HNSW index does the work, and carry the
  // baseline distance along for the margin test below.
  const rows = await sql<(AssetRow & { distance: number; base_distance: number })[]>`
    SELECT ${sql.unsafe(assetColumnsWithExif())},
           (em.embedding <=> ${vectors.query}::vector)    AS distance,
           (em.embedding <=> ${vectors.baseline}::vector) AS base_distance
    FROM asset_embeddings em
    JOIN assets a ON a.id = em.asset_id
    LEFT JOIN asset_exif e ON e.asset_id = a.id
    WHERE a.owner_id = ${userId}
      AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked
    ORDER BY em.embedding <=> ${vectors.query}::vector
    LIMIT ${limit}
  `;

  // margin = how much better the query fits this photo than a generic phrase.
  // Cosine distance is 1 - similarity, so the two 1s cancel and the margin is
  // simply the difference of the distances.
  return rows
    .map((row) => ({
      asset: toAssetDto(row),
      margin: Number(row.base_distance) - Number(row.distance),
      score: 1 - Number(row.distance),
    }))
    .filter((hit) => hit.margin >= threshold)
    .map(({ asset, score }): SearchHit => ({ asset, score }));
}

/** Filename, camera, place. */
async function searchDetails(userId: string, query: string, limit: number): Promise<Asset[]> {
  const pattern = `%${query.replace(/[%_]/g, (m) => `\\${m}`)}%`;

  const rows = await sql<AssetRow[]>`
    SELECT ${sql.unsafe(assetColumnsWithExif())}
    FROM assets a
    LEFT JOIN asset_exif e ON e.asset_id = a.id
    WHERE a.owner_id = ${userId}
      AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked
      AND (
        a.original_filename ILIKE ${pattern}
        OR e.make  ILIKE ${pattern}
        OR e.model ILIKE ${pattern}
        OR e.city  ILIKE ${pattern}
        OR e.state ILIKE ${pattern}
        OR e.country ILIKE ${pattern}
      )
    ORDER BY a.taken_at DESC
    LIMIT ${limit}
  `;
  return rows.map(toAssetDto);
}

export async function searchRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  /** Photos that look like what was described. */
  app.post('/', async (request) => {
    const { userId } = auth(request);
    const body = z
      .object({
        query: z.string().min(1).max(300),
        threshold: z.number().min(0).max(1).default(DEFAULT_THRESHOLD),
        limit: z.number().int().min(1).max(200).default(DEFAULT_LIMIT),
      })
      .parse(request.body);
    return searchContent(userId, body.query, body.threshold, body.limit);
  });

  /**
   * What the search box uses: people, groups and dates in the words narrow the
   * photos down, and the rest is matched by what they show. Words with none of
   * those are searched for as a whole, by content or, with the search model
   * off, by details.
   */
  app.post('/combined', async (request) => {
    const { userId } = auth(request);
    const body = z
      .object({
        query: z.string().trim().min(1).max(300),
        /** Today where the person is: "last week" is about their week, not the server's. */
        today: z.string().date().optional(),
        /** Words not to read as a person or a date after all, as a filter's `source` had them. */
        literal: z.array(z.string().max(300)).max(20).default([]),
      })
      .parse(request.body);

    // Ready, or idle until first asked. While it loads, a person or a date
    // still finds photos, so those searches do not wait for it.
    const canEmbed = config.ENABLE_ML && !['loading', 'error'].includes(getMlStatus().state);
    const combined = await combinedSearch({
      userId,
      query: body.query,
      today: body.today ?? new Date().toISOString().slice(0, 10),
      literal: body.literal,
      embed: canEmbed ? embedPhrase : null,
      threshold: DEFAULT_THRESHOLD,
    });
    if (combined) return combined;

    const assets = config.ENABLE_ML
      ? (await searchContent(userId, body.query, DEFAULT_THRESHOLD, DEFAULT_LIMIT)).map((hit) => hit.asset)
      : await searchDetails(userId, body.query, DEFAULT_LIMIT);
    return {
      filters: [],
      text: body.query,
      textIgnored: false,
      assets,
      order: config.ENABLE_ML ? 'relevance' : 'date',
      hasMore: false,
    } satisfies CombinedSearch;
  });

  /**
   * Plain metadata search: filename, camera, place. Always available, and it is
   * what the UI falls back to when ML is off or the model is still loading.
   */
  app.get('/metadata', async (request) => {
    const { userId } = auth(request);
    const { q, limit } = z
      .object({ q: z.string().min(1).max(200), limit: z.coerce.number().int().min(1).max(200).default(80) })
      .parse(request.query);

    return searchDetails(userId, q, limit);
  });

  /** Progress indicator for the UI: how much of the library is indexed. */
  app.get('/status', async (request) => {
    const { userId } = auth(request);
    const [row] = await sql<{ total: number; indexed: number }[]>`
      SELECT
        COUNT(*)::int AS total,
        COUNT(em.asset_id)::int AS indexed
      FROM assets a
      LEFT JOIN asset_embeddings em ON em.asset_id = a.id
      WHERE a.owner_id = ${userId} AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked
    `;
    const status = getMlStatus();
    return {
      enabled: config.ENABLE_ML,
      model: status.model,
      state: status.state,
      message: status.message,
      total: row?.total ?? 0,
      indexed: row?.indexed ?? 0,
      /** Assets still waiting on an embedding job. */
      pending: Math.max(0, (row?.total ?? 0) - (row?.indexed ?? 0)),
    };
  });
}
