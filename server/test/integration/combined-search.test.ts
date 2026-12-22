import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import type { CombinedSearch } from '@platen/shared';
import { bearer, createUser, registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

let h: Harness;
let token: string;
let userId: string;
/** Photo ids by the name the test gave them. */
const photo: Record<string, string> = {};

/** A vector pointing one way: photos and phrases about the same thing point the same way. */
const pointing = (axis: number): string => `[${Array.from({ length: 512 }, (_, i) => (i === axis ? 1 : 0)).join(',')}]`;
const BEACH = 0;
const DOG = 1;
const GENERIC = 2;

async function add(name: string, takenAt: string, options: { offset?: string; shows?: number; video?: boolean } = {}): Promise<void> {
  const { asset } = await upload(h.app, token, uniqueBytes(), `${name}.jpg`);
  photo[name] = asset.id;
  await h.sql`
    UPDATE assets SET taken_at = ${takenAt}, taken_at_offset = ${options.offset ?? null},
                      type = ${options.video ? 'video' : 'image'}
    WHERE id = ${asset.id}
  `;
  if (options.shows !== undefined) {
    await h.sql`
      INSERT INTO asset_embeddings (asset_id, embedding, model)
      VALUES (${asset.id}, ${pointing(options.shows)}::vector, 'test')
      ON CONFLICT (asset_id) DO UPDATE SET embedding = EXCLUDED.embedding
    `;
  }
}

async function person(name: string, photos: string[], hidden = false): Promise<string> {
  const [row] = await h.sql<{ id: string }[]>`
    INSERT INTO people (owner_id, name, is_hidden) VALUES (${userId}, ${name}, ${hidden}) RETURNING id
  `;
  for (const name of photos) {
    await h.sql`
      INSERT INTO faces (asset_id, person_id, bbox_x, bbox_y, bbox_w, bbox_h)
      VALUES (${photo[name]!}, ${row!.id}, 0.1, 0.1, 0.2, 0.2)
    `;
  }
  return row!.id;
}

/** The names of the photos found, in order. */
const namesOf = (result: CombinedSearch): string[] =>
  result.assets.map((asset) => Object.keys(photo).find((name) => photo[name] === asset.id) ?? 'someone else’s');

async function search(query: string, more: { literal?: string[]; as?: string } = {}): Promise<CombinedSearch> {
  const response = await h.app.inject({
    method: 'POST',
    url: '/api/search/combined',
    headers: bearer(more.as ?? token),
    payload: { query, today: '2026-12-22', literal: more.literal },
  });
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}

before(async () => {
  h = await setup();
  const admin = await registerFirstUser(h.app);
  token = admin.accessToken;
  userId = admin.user.id;

  await add('samBeach', '2026-07-10T12:00:00Z', { shows: BEACH });
  await add('samDog', '2026-07-12T12:00:00Z', { shows: DOG });
  await add('samWinter', '2026-01-15T12:00:00Z', { shows: BEACH });
  await add('annaBeach', '2026-07-11T12:00:00Z', { shows: BEACH });
  await add('both', '2025-08-01T12:00:00Z', { shows: DOG });
  await add('nobody', '2026-07-13T12:00:00Z', { shows: BEACH });
  await add('film', '2025-08-02T12:00:00Z', { video: true });
  // Late on New Year's Eve in New York is already January in UTC.
  await add('newYork', '2024-01-01T03:30:00Z', { offset: '-05:00' });

  const sam = await person('Sam Smith', ['samBeach', 'samDog', 'samWinter', 'both', 'film']);
  const anna = await person('Anna', ['annaBeach', 'both']);
  await person('Hidden', ['nobody'], true);
  for (const [name, matchAll] of [['Family', false], ['Duo', true]] as const) {
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/groups',
      headers: bearer(token),
      payload: { name, personIds: [sam, anna], matchAll },
    });
    assert.equal(created.statusCode, 201, created.body);
  }
});

after(async () => {
  await h.close();
});

describe('search by who and when', () => {
  it('puts people and dates together, newest first', async () => {
    const result = await search('Sam last summer');
    assert.deepEqual(namesOf(result), ['samDog', 'samBeach']);
    assert.deepEqual(result.filters.map((f) => [f.kind, f.label]), [['person', 'Sam Smith'], ['date', 'Summer 2026']]);
    assert.equal(result.order, 'date');
    assert.equal(result.textIgnored, false);
    assert.equal(result.hasMore, false);
  });

  it('wants everyone named, either one, or one without the other', async () => {
    assert.deepEqual(namesOf(await search('Sam and Anna')), ['both']);
    assert.deepEqual(namesOf(await search('Sam or Anna in july')).sort(), ['annaBeach', 'samBeach', 'samDog']);
    assert.deepEqual(namesOf(await search('Anna without Sam')), ['annaBeach']);
  });

  it('knows groups, with any of their people or all of them', async () => {
    assert.deepEqual(namesOf(await search('family 2025')), ['film', 'both']);
    assert.deepEqual(namesOf(await search('duo')), ['both']);
  });

  it('goes by the date on the camera', async () => {
    assert.deepEqual(namesOf(await search('2023')), ['newYork']);
    assert.deepEqual(namesOf(await search('december 31 2023')), ['newYork']);
    assert.deepEqual(namesOf(await search('2024')), []);
  });

  it('finds the same days in any year, over New Year too', async () => {
    assert.deepEqual(namesOf(await search('in winter')), ['samWinter', 'newYork']);
    assert.deepEqual(namesOf(await search('in august')), ['film', 'both']);
    assert.deepEqual(namesOf(await search('in winter since 2025')), ['samWinter']);
    assert.deepEqual(namesOf(await search('Sam 2025 and january 2026')), ['samWinter', 'film', 'both']);
  });

  it('finds videos', async () => {
    assert.deepEqual(namesOf(await search('videos of Sam')), ['film']);
  });

  it('does not know hidden people, or other people’s', async () => {
    assert.deepEqual((await search('hidden')).filters, []);
    const other = await createUser(h.app, token, 'other@example.com');
    const theirs = await search('Sam last summer', { as: other.accessToken });
    assert.deepEqual(theirs.filters.map((f) => f.kind), ['date']);
    assert.deepEqual(theirs.assets, []);
  });

  it('says so when the rest of the words found nothing', async () => {
    const result = await search('Sam surfing last summer');
    assert.equal(result.text, 'surfing');
    assert.equal(result.textIgnored, true);
    assert.deepEqual(namesOf(result), ['samDog', 'samBeach']);
  });

  it('looks for the rest in file names with the search model off', async () => {
    const result = await search('Sam dog.jpg last summer');
    assert.equal(result.textIgnored, false);
    assert.deepEqual(namesOf(result), ['samDog']);
  });

  it('takes words as they are when asked, and searches plainly without any', async () => {
    const plain = await search('samDog');
    assert.deepEqual([plain.filters, namesOf(plain)], [[], ['samDog']]);
    const taken = await search('sam', { literal: ['sam'] });
    assert.deepEqual(taken.filters, []);
    assert.deepEqual(namesOf(taken).sort(), ['samBeach', 'samDog', 'samWinter']);
  });
});

describe('search by who, when and what', () => {
  const find = async (query: string) => {
    const { combinedSearch } = await import('../../src/services/combined-search.js');
    const asked: string[] = [];
    const result = await combinedSearch({
      userId,
      query,
      today: '2026-12-22',
      literal: [],
      threshold: 0.02,
      embed: async (text) => {
        asked.push(text);
        return { query: pointing(text === 'beach' ? BEACH : 3), baseline: pointing(GENERIC) };
      },
    });
    assert.ok(result);
    return { result, asked };
  };

  it('ranks only the photos the person and the date fit', async () => {
    const { result, asked } = await find('Sam at the beach last summer');
    assert.deepEqual(asked, ['beach']);
    assert.deepEqual(namesOf(result), ['samBeach']);
    assert.equal(result.order, 'relevance');
  });

  it('finds a photo however many others in the library are a closer match', async () => {
    // More nearest neighbours than the vector index returns for one search.
    await h.sql`
      WITH more AS (
        INSERT INTO assets (owner_id, checksum, type, original_filename, storage_path, mime_type, file_size, taken_at)
        SELECT ${userId}, decode(md5('crowd' || n), 'hex'), 'image', 'crowd.jpg', 'crowd/' || n, 'image/jpeg', 1, '2020-01-01'
        FROM generate_series(1, 300) AS n
        RETURNING id
      )
      INSERT INTO asset_embeddings (asset_id, embedding, model) SELECT id, ${pointing(BEACH)}::vector, 'test' FROM more
    `;
    const { result } = await find('Sam at the beach in january');
    assert.deepEqual(namesOf(result), ['samWinter']);
  });

  it('falls back to the person and the date when nothing looks like it', async () => {
    const { result } = await find('Sam surfing last summer');
    assert.equal(result.textIgnored, true);
    assert.deepEqual(namesOf(result), ['samDog', 'samBeach']);
  });
});

describe('search by where', () => {
  const put = async (name: string, lat: number, lng: number): Promise<void> => {
    await h.sql`
      INSERT INTO asset_exif (asset_id, latitude, longitude) VALUES (${photo[name]!}, ${lat}, ${lng})
      ON CONFLICT (asset_id) DO UPDATE SET latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude
    `;
  };
  const placeOf = async (id: string) => {
    const response = await h.app.inject({ method: 'GET', url: `/api/assets/${id}`, headers: bearer(token) });
    const { exif } = response.json();
    return [exif?.city, exif?.state, exif?.country];
  };

  before(async () => {
    await put('samBeach', 43.6953, 7.2656); // Nice.
    await put('samDog', 48.8584, 2.2945); // Paris.
    await put('annaBeach', 51.3727, -0.1099); // Croydon.
    await put('newYork', 40.758, -73.9855);
    await put('nobody', 35, -40); // The middle of the Atlantic.
  });

  it('names the places of photos already stored, once', async () => {
    const { nameMissingPlaces } = await import('../../src/services/places.js');
    assert.equal(await nameMissingPlaces(), 4);
    assert.equal(await nameMissingPlaces(), 0);
    assert.deepEqual(await placeOf(photo.samDog!), ['Paris', null, 'France']);
    assert.deepEqual(await placeOf(photo.newYork!), ['New York City', 'New York', 'United States']);
    assert.deepEqual(await placeOf(photo.nobody!), [null, null, null]);
  });

  it('names the place of a new photo from its file, and keeps it for an edited copy without one', async () => {
    const { default: sharp } = await import('sharp');
    const { runJob } = await import('../../src/jobs/handlers.js');
    const plain = sharp({ create: { width: 64, height: 48, channels: 3, background: '#357' } }).jpeg();
    const located = await plain
      .clone()
      .withExif({
        IFD3: {
          GPSLatitudeRef: 'S', GPSLatitude: '33/1 51/1 24/1', GPSLongitudeRef: 'E', GPSLongitude: '151/1 12/1 55/1',
        },
      })
      .toBuffer();
    const { asset } = await upload(h.app, token, located, 'opera.jpg');
    photo.opera = asset.id;
    await runJob('metadata', { assetId: asset.id });
    assert.deepEqual(await placeOf(asset.id), ['Sydney', 'New South Wales', 'Australia']);

    // The metadata job reads the new file, which says nothing about where.
    const copy = (await upload(h.app, token, await plain.clone().toBuffer(), 'copy.jpg')).asset.id;
    await h.sql`
      INSERT INTO asset_exif (asset_id, latitude, longitude)
      SELECT ${copy}, latitude, longitude FROM asset_exif WHERE asset_id = ${asset.id}
    `;
    await runJob('metadata', { assetId: copy });
    assert.deepEqual(await placeOf(copy), ['Sydney', 'New South Wales', 'Australia']);
    await h.sql`DELETE FROM assets WHERE id = ${copy}`;
  });

  it('puts the place together with people and dates', async () => {
    const result = await search('Sam in France last summer');
    assert.deepEqual(namesOf(result), ['samDog', 'samBeach']);
    assert.deepEqual(result.filters.map((f) => [f.kind, f.label]), [
      ['person', 'Sam Smith'], ['place', 'France'], ['date', 'Summer 2026'],
    ]);
    assert.deepEqual(namesOf(await search('Sam in Paris')), ['samDog']);
    assert.deepEqual(namesOf(await search('Paris, France')), ['samDog']);
    assert.deepEqual(namesOf(await search('Anna in Paris')), []);
  });

  it('finds a suburb by its city, and a city by its state', async () => {
    assert.deepEqual(namesOf(await search('london')), ['annaBeach']);
    assert.deepEqual(namesOf(await search('new york')), ['newYork']);
    assert.deepEqual(namesOf(await search('NYC')), ['newYork']);
  });

  it('takes several places as either, and leaves out the ones not wanted', async () => {
    assert.deepEqual(namesOf(await search('Paris and London')).sort(), ['annaBeach', 'samDog']);
    assert.deepEqual(namesOf(await search('France without Paris')), ['samBeach']);
    assert.deepEqual(namesOf(await search('Sam not in France')), ['samWinter', 'film', 'both']);
  });

  it('finds them in the older search by details too', async () => {
    const response = await h.app.inject({ method: 'GET', url: '/api/search/metadata?q=australia', headers: bearer(token) });
    assert.equal(response.statusCode, 200, response.body);
    assert.match(response.body, new RegExp(photo.opera!));
  });

  it('does not say where other people’s photos are', async () => {
    const other = await createUser(h.app, token, 'elsewhere@example.com');
    const result = await search('Paris', { as: other.accessToken });
    assert.deepEqual([result.filters, result.assets], [[], []]);
  });
});
