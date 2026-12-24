/** Names the places photos were taken in (lib/places.ts), next to their coordinates. */
import { sql } from '../db/index.js';
import { placeAt } from '../lib/places.js';

/** Few enough that naming them does not hold up anything else the server is doing. */
const BATCH = 200;

interface Located {
  asset_id: string;
  latitude: number;
  longitude: number;
}

async function savePlaces(rows: Located[]): Promise<number> {
  const named = rows.flatMap((row) => {
    const place = placeAt(row.latitude, row.longitude);
    return place ? [{ id: row.asset_id, ...place }] : [];
  });
  if (named.length === 0) return 0;
  await sql`
    UPDATE asset_exif e SET city = p.city, state = p.state, country = p.country
    FROM unnest(
      ${named.map((one) => one.id)}::uuid[], ${named.map((one) => one.city)}::text[],
      ${named.map((one) => one.state)}::text[], ${named.map((one) => one.country)}::text[]
    ) AS p(asset_id, city, state, country)
    WHERE e.asset_id = p.asset_id
  `;
  return named.length;
}

export async function nameAssetPlace(assetId: string): Promise<void> {
  await savePlaces(await sql<Located[]>`
    SELECT asset_id, latitude, longitude FROM asset_exif
    WHERE asset_id = ${assetId} AND latitude IS NOT NULL AND longitude IS NOT NULL
  `);
}

/**
 * Photos from before the server named places. The few that are nowhere in
 * particular are looked at again each time, which takes next to nothing.
 */
export async function nameMissingPlaces(): Promise<number> {
  let count = 0;
  let after = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    const rows = await sql<Located[]>`
      SELECT asset_id, latitude, longitude FROM asset_exif
      WHERE latitude IS NOT NULL AND longitude IS NOT NULL AND country IS NULL AND asset_id > ${after}
      ORDER BY asset_id LIMIT ${BATCH}
    `;
    count += await savePlaces(rows);
    if (rows.length < BATCH) return count;
    after = rows.at(-1)!.asset_id;
  }
}
