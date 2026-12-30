/**
 * Search by who, where, when and what at once: "Sam at the beach last summer".
 *
 * lib/search-query.ts takes the words apart; this finds the photos. The people,
 * places and dates are exact, so they decide which photos are looked at, and what
 * is left of the words ranks those by what they show.
 */
import type { Asset, CombinedSearch, SearchFilter } from '@platen/shared';
import { sql } from '../db/index.js';
import { assetColumnsWithExif, toAssetDto, type AssetRow } from '../lib/mappers.js';
import { addDays, type DateSpan } from '../lib/search-dates.js';
import { namesOf, type Place } from '../lib/places.js';
import { parseQuery, type KnownPerson, type QueryFilter } from '../lib/search-query.js';

/** A phrase as vectors, and the generic one it is measured against (see services/ml.ts). */
export interface QueryVectors {
  query: string;
  baseline: string;
}

export interface CombinedSearchOptions {
  userId: string;
  query: string;
  /** Today where the person is, YYYY-MM-DD. */
  today: string;
  /** Filters' words the person said to take as they are. */
  literal: string[];
  /**
   * Turns what is left of the words into vectors. Null when the server cannot
   * (search model off or not ready): the words are then looked for in file
   * names, cameras and places.
   */
  embed: ((text: string) => Promise<QueryVectors>) | null;
  /** How much better than a generic phrase the words have to fit a photo. */
  threshold: number;
}

/** Ranked results past this are noise; a filter's photos are all wanted, within reason. */
const MAX_RANKED = 200;
const MAX_FILTERED = 500;

/** The camera's wall clock, as /assets/memories and the clients' day groups have it. */
const localTaken = sql`(a.taken_at AT TIME ZONE 'UTC' + COALESCE(a.taken_at_offset, '+00:00')::interval)`;

function withinSpan(span: DateSpan) {
  if (span.yearly) {
    const day = sql`to_char(${localTaken}, 'MM-DD')`;
    return span.from <= span.to
      ? sql`${day} BETWEEN ${span.from} AND ${span.to}`
      : sql`(${day} >= ${span.from} OR ${day} <= ${span.to})`;
  }
  // The stored instant, two days wider either way (time zones are up to 14 hours
  // off), is what the index can use; the wall clock then decides.
  const { from, to } = span;
  return sql`(
    ${from ? sql`a.taken_at >= ${addDays(from, -2)}::date AND ${localTaken} >= ${from}::date` : sql`true`}
    AND ${to ? sql`a.taken_at < ${addDays(to, 3)}::date AND ${localTaken} < ${addDays(to, 1)}::date` : sql`true`}
  )`;
}

type Condition = ReturnType<typeof withinSpan>;

const anyOf = (conditions: Condition[]): Condition => sql`(${conditions.reduce((all, one) => sql`${all} OR ${one}`)})`;

function takenIn(places: Place[]): Condition {
  const names = (part: keyof Place): string[] => places.map((place) => place[part] ?? '');
  return sql`EXISTS (
    SELECT 1 FROM asset_exif p
    JOIN unnest(${names('city')}::text[], ${names('state')}::text[], ${names('country')}::text[]) AS w(city, state, country)
      ON COALESCE(p.city, '') = w.city AND COALESCE(p.state, '') = w.state AND p.country = w.country
    WHERE p.asset_id = a.id
  )`;
}

/** The filters as one condition on `a` (assets). A place's id is where it is in `places`. */
function matching(filters: QueryFilter[], places: Place[]): Condition {
  const all: Condition[] = [];
  /** "Paris and Rome" means either, but "a hotel in Paris, the one in France" means both. */
  let where: number[] | null = null;
  for (const filter of filters) {
    if (filter.kind === 'person') {
      const shown = sql`EXISTS (
        SELECT 1 FROM faces f WHERE f.asset_id = a.id AND f.person_id = ANY(${filter.personIds}::uuid[])
      )`;
      all.push(filter.without ? sql`NOT ${shown}` : shown);
    } else if (filter.kind === 'group') {
      // Any of its people, or all of them together, as the group's own page does.
      const shown = sql`EXISTS (
        SELECT 1 FROM people_groups g JOIN people_group_members m ON m.group_id = g.id
        LEFT JOIN faces f ON f.person_id = m.person_id AND f.asset_id = a.id
        WHERE g.id = ${filter.groupId}
        GROUP BY g.id
        HAVING CASE WHEN g.match_all
                 THEN COUNT(DISTINCT f.person_id) = COUNT(DISTINCT m.person_id)
                 ELSE COUNT(f.person_id) > 0 END
      )`;
      all.push(filter.without ? sql`NOT ${shown}` : shown);
    } else if (filter.kind === 'place') {
      if (filter.without) {
        all.push(sql`NOT ${takenIn(filter.placeIds.map((id) => places[id]!))}`);
      } else {
        const both: number[] = where?.filter((id) => filter.placeIds.includes(id)) ?? [];
        where = both.length > 0 ? both : [...(where ?? []), ...filter.placeIds];
      }
    } else if (filter.kind === 'video') {
      all.push(sql`a.type = 'video'`);
    }
  }

  if (where) all.push(takenIn(where.map((id) => places[id]!)));

  // Two stretches of time mean either ("2021 and 2023"), but "in winter since
  // 2020" means both.
  const spans = filters.flatMap((filter) => (filter.kind === 'date' ? [filter.span] : []));
  for (const yearly of [false, true]) {
    const same = spans.filter((span) => span.yearly === yearly);
    if (same.length > 0) all.push(anyOf(same.map(withinSpan)));
  }

  return all.length > 0 ? all.reduce((some, one) => sql`${some} AND ${one}`) : sql`true`;
}

/** Best match first, and only photos the words fit clearly better than a generic phrase. */
async function byContent(userId: string, where: Condition, vectors: QueryVectors, threshold: number): Promise<Asset[]> {
  // Every photo the filters fit is compared (MATERIALIZED, and sorted only
  // afterwards), not the nearest ones in the whole library that the vector
  // index would return: hardly any of those may be the person's.
  const rows = await sql<AssetRow[]>`
    WITH fits AS MATERIALIZED (
      SELECT a.id FROM assets a
      WHERE a.owner_id = ${userId} AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked AND ${where}
    ), ranked AS MATERIALIZED (
      SELECT em.asset_id,
             em.embedding <=> ${vectors.query}::vector AS distance,
             em.embedding <=> ${vectors.baseline}::vector AS base_distance
      FROM fits JOIN asset_embeddings em ON em.asset_id = fits.id
    )
    SELECT ${sql.unsafe(assetColumnsWithExif())}
    FROM ranked r
    JOIN assets a ON a.id = r.asset_id
    LEFT JOIN asset_exif e ON e.asset_id = a.id
    WHERE r.base_distance - r.distance >= ${threshold}
    ORDER BY r.distance, a.id
    LIMIT ${MAX_RANKED + 1}
  `;
  return rows.map(toAssetDto);
}

/** File name, camera or place, newest first; without words, everything the filters fit. */
async function byDetails(userId: string, where: Condition, text: string): Promise<Asset[]> {
  const pattern = `%${text.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const rows = await sql<AssetRow[]>`
    SELECT ${sql.unsafe(assetColumnsWithExif())}
    FROM assets a
    LEFT JOIN asset_exif e ON e.asset_id = a.id
    WHERE a.owner_id = ${userId} AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked AND ${where}
      ${
        text
          ? sql`AND (
              a.original_filename ILIKE ${pattern} OR e.make ILIKE ${pattern} OR e.model ILIKE ${pattern}
              OR e.city ILIKE ${pattern} OR e.state ILIKE ${pattern} OR e.country ILIKE ${pattern}
            )`
          : sql``
      }
    ORDER BY a.taken_at DESC, a.id DESC
    LIMIT ${MAX_FILTERED + 1}
  `;
  return rows.map(toAssetDto);
}

/** Whether most of their located photos are from south of the equator. */
async function livesSouth(userId: string): Promise<boolean> {
  const [row] = await sql<{ south: boolean | null }[]>`
    SELECT AVG(CASE WHEN e.latitude < 0 THEN 1 ELSE 0 END) > 0.5 AS south
    FROM asset_exif e JOIN assets a ON a.id = e.asset_id
    WHERE a.owner_id = ${userId} AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked AND e.latitude IS NOT NULL AND e.latitude <> 0
  `;
  return row?.south ?? false;
}

function toFilterDto(filter: QueryFilter, faces: Map<string, string | null>): SearchFilter {
  const only = filter.kind === 'person' && filter.personIds.length === 1 ? filter.personIds[0]! : null;
  return {
    kind: filter.kind,
    label: filter.label,
    source: filter.source,
    coverFaceId: only ? (faces.get(only) ?? null) : null,
  };
}

/**
 * Null when nothing in the words was a person, a group, a place, a date or a video:
 * that is an ordinary search, which the caller already knows how to do.
 */
export async function combinedSearch(options: CombinedSearchOptions): Promise<CombinedSearch | null> {
  const { userId } = options;
  const [people, groups, places, southern] = await Promise.all([
    sql<(KnownPerson & { cover_face_id: string | null })[]>`
      SELECT id, name, (SELECT f.id FROM open_faces f WHERE f.id = cover_face_id) AS cover_face_id FROM people
      WHERE owner_id = ${userId} AND name IS NOT NULL AND is_hidden = false
    `,
    sql<{ id: string; name: string }[]>`SELECT id, name FROM people_groups WHERE owner_id = ${userId}`,
    sql<Place[]>`
      SELECT DISTINCT e.city, e.state, e.country FROM asset_exif e JOIN assets a ON a.id = e.asset_id
      WHERE a.owner_id = ${userId} AND a.deleted_at IS NULL AND a.live_photo_id IS NULL AND NOT a.is_locked AND e.country IS NOT NULL
    `,
    /summer|winter|spring|autumn|fall/i.test(options.query) ? livesSouth(userId) : false,
  ]);

  const { filters, text } = parseQuery(options.query, {
    today: options.today,
    southern,
    people,
    groups,
    places: places.flatMap((place, id) => namesOf(place).map((name) => ({ id, ...name }))),
    literal: options.literal,
  });
  if (filters.length === 0) return null;

  const where = matching(filters, places);
  const faces = new Map(people.map((person) => [person.id, person.cover_face_id]));
  const answer = (assets: Asset[], order: CombinedSearch['order'], textIgnored: boolean): CombinedSearch => {
    const max = order === 'relevance' ? MAX_RANKED : MAX_FILTERED;
    return {
      filters: filters.map((filter) => toFilterDto(filter, faces)),
      text,
      textIgnored,
      assets: assets.slice(0, max),
      order,
      hasMore: assets.length > max,
    };
  };

  if (text) {
    if (options.embed) {
      const found = await byContent(userId, where, await options.embed(text), options.threshold);
      if (found.length > 0) return answer(found, 'relevance', false);
    }
    const named = await byDetails(userId, where, text);
    if (named.length > 0) return answer(named, 'date', false);
  }
  // Sam last summer, but no beach: better all of those than nothing, said plainly.
  return answer(await byDetails(userId, where, ''), 'date', text !== '');
}
