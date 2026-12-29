import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { bearer, multipartBody, registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

let h: Harness;
let token: string;
let userId: string;

before(async () => {
  h = await setup();
  const admin = await registerFirstUser(h.app);
  token = admin.accessToken;
  userId = admin.user.id;
});

after(async () => {
  await h.close();
});

/** Every file under a directory, recursively. */
async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

const ids = (body: { items: { id: string }[] }) => body.items.map((item) => item.id).sort();

describe('checking before an upload', () => {
  it('says which stored photos are in the trash', async () => {
    const kept = uniqueBytes();
    const binned = uniqueBytes();
    const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
    await upload(h.app, token, kept);
    const { id } = (await upload(h.app, token, binned)).asset;
    const post = (url: string, payload: object) =>
      h.app.inject({ method: 'POST', url, headers: bearer(token), payload });
    await post('/api/assets/delete', { ids: [id] });

    const response = await post('/api/assets/check', {
      checksums: [sha(kept), sha(binned), sha(uniqueBytes())],
    });
    const { existing, trashed } = response.json();
    assert.deepEqual(Object.keys(existing).sort(), [sha(kept), sha(binned)].sort());
    assert.deepEqual(trashed, [sha(binned)]);

    // Left in the trash it would be counted by the tests below.
    await post('/api/assets/delete', { ids: [id], permanent: true });
  });
});

describe('boolean query parameters', () => {
  it('read "false" as false', async () => {
    const live = (await upload(h.app, token, uniqueBytes())).asset.id;
    const binned = (await upload(h.app, token, uniqueBytes())).asset.id;
    await h.app.inject({
      method: 'POST',
      url: '/api/assets/delete',
      headers: bearer(token),
      payload: { ids: [binned] },
    });

    const notTrashed = await h.app.inject({ method: 'GET', url: '/api/assets?trashed=false', headers: bearer(token) });
    assert.equal(notTrashed.statusCode, 200, notTrashed.body);
    assert.ok(ids(notTrashed.json()).includes(live));
    assert.ok(!ids(notTrashed.json()).includes(binned));

    const trashed = await h.app.inject({ method: 'GET', url: '/api/assets?trashed=true', headers: bearer(token) });
    assert.deepEqual(ids(trashed.json()), [binned]);
  });

  it('do not turn ?download=false into a download', async () => {
    const id = (await upload(h.app, token, uniqueBytes(), 'keep.jpg')).asset.id;
    const response = await h.app.inject({
      method: 'GET',
      url: `/api/assets/${id}/original?download=false`,
      headers: bearer(token),
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-disposition'], undefined);
  });

  it('reject values that are not booleans', async () => {
    const response = await h.app.inject({ method: 'GET', url: '/api/assets?favorite=maybe', headers: bearer(token) });
    assert.equal(response.statusCode, 400);
  });
});

describe('an upload whose row cannot be written', () => {
  const send = (filename: string) => {
    const body = multipartBody({ filename, contentType: 'image/jpeg', data: uniqueBytes() });
    return h.app.inject({
      method: 'POST',
      url: '/api/assets/upload',
      headers: { ...bearer(token), ...body.headers },
      payload: body.payload,
    });
  };

  before(async () => {
    // Deterministic stand-ins for what timing makes rare: an identical upload
    // landing between the duplicate check and the insert, and an insert that
    // simply fails.
    await h.sql.unsafe(`
      CREATE FUNCTION test_upload_trouble() RETURNS trigger AS $fn$
      BEGIN
        IF NEW.original_filename = 'race.jpg' THEN
          INSERT INTO assets (owner_id, checksum, type, original_filename, storage_path,
                              mime_type, file_size, taken_at)
          VALUES (NEW.owner_id, NEW.checksum, NEW.type, 'winner.jpg', 'elsewhere/winner.jpg',
                  NEW.mime_type, NEW.file_size, NEW.taken_at);
        ELSIF NEW.original_filename = 'broken.jpg' THEN
          RAISE EXCEPTION 'simulated failure';
        END IF;
        RETURN NEW;
      END;
      $fn$ LANGUAGE plpgsql;
      CREATE TRIGGER test_upload_trouble BEFORE INSERT ON assets
        FOR EACH ROW EXECUTE FUNCTION test_upload_trouble();
    `);
  });

  after(async () => {
    await h.sql.unsafe('DROP TRIGGER test_upload_trouble ON assets; DROP FUNCTION test_upload_trouble();');
  });

  it('answers "duplicate" when an identical upload won the race', async () => {
    const before = await filesUnder(join(h.libraryPath, userId));
    const response = await send('race.jpg');
    assert.equal(response.statusCode, 200, response.body);
    const result = response.json();
    assert.equal(result.duplicate, true);
    assert.equal(result.asset.originalFilename, 'winner.jpg');
    assert.deepEqual(await filesUnder(join(h.libraryPath, userId)), before, 'the losing copy stayed on disk');
  });

  it('leaves no original behind when the insert fails', async () => {
    const before = await filesUnder(join(h.libraryPath, userId));
    const response = await send('broken.jpg');
    assert.equal(response.statusCode, 500);
    assert.deepEqual(await filesUnder(join(h.libraryPath, userId)), before, 'an original was left with no row');
  });
});

describe('a phone asking what it has backed up', () => {
  it('learns which server photo each of its files became', async () => {
    const data = uniqueBytes();
    const body = multipartBody(
      { filename: 'phone.jpg', contentType: 'image/jpeg', data },
      { takenAt: '2024-06-01T12:00:00Z', deviceId: 'pixel-1', deviceAssetId: 'media-42' },
    );
    const uploaded = await h.app.inject({
      method: 'POST',
      url: '/api/assets/upload',
      headers: { ...bearer(token), ...body.headers },
      payload: body.payload,
    });
    assert.equal(uploaded.statusCode, 201, uploaded.body);
    const assetId = (uploaded.json() as { asset: { id: string } }).asset.id;

    const response = await h.app.inject({ method: 'GET', url: '/api/assets/device/pixel-1', headers: bearer(token) });
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), {
      deviceAssetIds: ['media-42'],
      assets: [{ deviceAssetId: 'media-42', assetId, fileSize: data.length }],
    });
  });
});

describe('an edited copy from the phone', () => {
  it('takes its original’s capture time, camera and place', async () => {
    const original = await upload(h.app, token, uniqueBytes());
    await h.sql`UPDATE assets SET taken_at = '2019-05-04T10:00:00Z', taken_at_offset = '+02:00' WHERE id = ${original.asset.id}`;
    await h.sql`
      INSERT INTO asset_exif (asset_id, make, model, latitude, longitude)
      VALUES (${original.asset.id}, 'Google', 'Pixel 8', 47.37, 8.54)
      ON CONFLICT (asset_id) DO UPDATE SET make = 'Google', model = 'Pixel 8', latitude = 47.37, longitude = 8.54
    `;

    const body = multipartBody(
      { filename: 'edited.jpg', contentType: 'image/jpeg', data: uniqueBytes() },
      { takenAt: '2026-11-29T09:00:00Z', editedFrom: original.asset.id },
    );
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/assets/upload',
      headers: { ...bearer(token), ...body.headers },
      payload: body.payload,
    });
    assert.equal(response.statusCode, 201, response.body);
    const copyId = (response.json() as { asset: { id: string } }).asset.id;

    const [copy] = await h.sql<{ taken_at: Date; taken_at_offset: string | null; model: string | null; latitude: number | null }[]>`
      SELECT a.taken_at, a.taken_at_offset, e.model, e.latitude
      FROM assets a LEFT JOIN asset_exif e ON e.asset_id = a.id
      WHERE a.id = ${copyId}
    `;
    assert.equal(copy?.taken_at.toISOString(), '2019-05-04T10:00:00.000Z');
    assert.equal(copy?.taken_at_offset, '+02:00');
    assert.equal(copy?.model, 'Pixel 8');
    assert.equal(Number(copy?.latitude), 47.37);
  });

  it('ignores an original that belongs to someone else or does not exist', async () => {
    const body = multipartBody(
      { filename: 'edited.jpg', contentType: 'image/jpeg', data: uniqueBytes() },
      { takenAt: '2026-11-29T09:00:00Z', editedFrom: '00000000-0000-4000-8000-000000000000' },
    );
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/assets/upload',
      headers: { ...bearer(token), ...body.headers },
      payload: body.payload,
    });
    assert.equal(response.statusCode, 201, response.body);
    const copyId = (response.json() as { asset: { id: string } }).asset.id;
    const [copy] = await h.sql<{ taken_at: Date }[]>`SELECT taken_at FROM assets WHERE id = ${copyId}`;
    assert.equal(copy?.taken_at.toISOString(), '2026-11-29T09:00:00.000Z');
  });
});

describe('places', () => {
  it('lists located photos for the map, and fetches the ones chosen there', async () => {
    const located = await upload(h.app, token, uniqueBytes());
    const nowhere = await upload(h.app, token, uniqueBytes());
    await h.sql`
      INSERT INTO asset_exif (asset_id, latitude, longitude)
      VALUES (${located.asset.id}, 46.95, 7.45), (${nowhere.asset.id}, 0, 0)
      ON CONFLICT (asset_id) DO UPDATE SET latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude
    `;

    const places = await h.app.inject({ method: 'GET', url: '/api/assets/places', headers: bearer(token) });
    assert.equal(places.statusCode, 200, places.body);
    const points = places.json() as { id: string; lat: number; lng: number }[];
    const point = points.find((p) => p.id === located.asset.id);
    assert.ok(point, 'the located photo is missing');
    assert.equal(point.lat, 46.95);
    assert.equal(point.lng, 7.45);
    assert.ok(!points.some((p) => p.id === nowhere.asset.id), 'a 0,0 position was put on the map');

    const lookup = await h.app.inject({
      method: 'POST',
      url: '/api/assets/lookup',
      headers: bearer(token),
      payload: { ids: [located.asset.id] },
    });
    assert.equal(lookup.statusCode, 200, lookup.body);
    assert.deepEqual(
      (lookup.json() as { id: string }[]).map((asset) => asset.id),
      [located.asset.id],
    );
  });
});

describe('lookalikes', () => {
  /** A 512-dimension unit vector along `axis`, nudged a little along `nudgeAxis`. */
  const vector = (axis: number, nudgeAxis = -1, nudge = 0): string => {
    const values = Array.from({ length: 512 }, (_, i) => (i === axis ? 1 : i === nudgeAxis ? nudge : 0));
    const length = Math.hypot(...values);
    return `[${values.map((v) => v / length).join(',')}]`;
  };

  it('groups photos taken minutes apart that look the same, the one to keep first', async () => {
    const first = await upload(h.app, token, uniqueBytes());
    const second = await upload(h.app, token, uniqueBytes());
    const different = await upload(h.app, token, uniqueBytes());
    const ids = [first.asset.id, second.asset.id, different.asset.id];

    await h.sql`UPDATE assets SET taken_at = '2023-03-03T10:00:00Z', width = 3000, height = 2000 WHERE id = ${ids[0]!}`;
    await h.sql`UPDATE assets SET taken_at = '2023-03-03T10:00:30Z', width = 4000, height = 3000 WHERE id = ${ids[1]!}`;
    await h.sql`UPDATE assets SET taken_at = '2023-03-03T10:01:00Z' WHERE id = ${ids[2]!}`;
    await h.sql`
      INSERT INTO asset_embeddings (asset_id, embedding, model) VALUES
        (${ids[0]!}, ${vector(0)}::vector, 'test'),
        (${ids[1]!}, ${vector(0, 1, 0.05)}::vector, 'test'),
        (${ids[2]!}, ${vector(2)}::vector, 'test')
      ON CONFLICT (asset_id) DO UPDATE SET embedding = EXCLUDED.embedding
    `;

    const response = await h.app.inject({ method: 'GET', url: '/api/assets/duplicates', headers: bearer(token) });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json() as { available: boolean; groups: { id: string }[][] };
    assert.equal(body.available, true);
    const group = body.groups.find((g) => g.some((asset) => ids.includes(asset.id)));
    assert.ok(group, 'the lookalikes were not grouped');
    // The bigger one first: it is the one to keep.
    assert.deepEqual(
      group.map((asset) => asset.id),
      [ids[1], ids[0]],
    );
  });
});

describe('photos the phone dates 1970', () => {
  const sendDated = async (filename: string, takenAt: string, data: Buffer = uniqueBytes()) => {
    const body = multipartBody({ filename, contentType: 'image/jpeg', data }, { takenAt });
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/assets/upload',
      headers: { ...bearer(token), ...body.headers },
      payload: body.payload,
    });
    assert.equal(response.statusCode, 201, response.body);
    return (response.json() as { asset: { id: string } }).asset.id;
  };
  const takenAt = async (id: string) =>
    (await h.sql<{ taken_at: Date }[]>`SELECT taken_at FROM assets WHERE id = ${id}`)[0]!.taken_at;

  /** A real, tiny JPEG with no EXIF, different every time. */
  const plainJpeg = async () => {
    const { default: sharp } = await import('sharp');
    const channel = () => Math.floor(Math.random() * 256);
    return sharp({ create: { width: 8, height: 8, channels: 3, background: { r: channel(), g: channel(), b: channel() } } })
      .jpeg()
      .toBuffer();
  };

  it('take the date in the filename instead', async () => {
    const id = await sendDated('IMG_20230514_183211.jpg', '1970-01-01T00:00:00.000Z');
    assert.equal((await takenAt(id)).toISOString(), '2023-05-14T18:32:11.000Z');
  });

  it('take the time they arrived when the filename has no date either', async () => {
    const before = Date.now();
    const id = await sendDated('IMG_1234.jpg', '1970-01-01T00:00:00.000Z');
    const at = (await takenAt(id)).getTime();
    assert.ok(at >= before - 1000 && at <= Date.now() + 1000, `dated ${new Date(at).toISOString()}`);
  });

  it('already stored are found at startup and given their real date', async () => {
    const named = await sendDated('PXL_20220102_030405123.jpg', '2024-01-01T00:00:00.000Z', await plainJpeg());
    const unnamed = await sendDated('photo-zero.jpg', '2024-01-01T00:00:00.000Z', await plainJpeg());
    await h.sql`UPDATE assets SET taken_at = '1970-01-01T00:00:00Z' WHERE id IN ${h.sql([named, unnamed])}`;
    await h.sql`DELETE FROM jobs WHERE type = 'metadata'`;

    const { queueImplausibleDates } = await import('../../src/jobs/backfill.js');
    assert.equal(await queueImplausibleDates(), 2);
    assert.equal(await queueImplausibleDates(), 0, 'queued twice');

    const { runJob } = await import('../../src/jobs/handlers.js');
    await runJob('metadata', { assetId: named });
    await runJob('metadata', { assetId: unnamed });
    assert.equal((await takenAt(named)).toISOString(), '2022-01-02T03:04:05.000Z');
    const [row] = await h.sql<{ taken_at: Date; created_at: Date }[]>`
      SELECT taken_at, created_at FROM assets WHERE id = ${unnamed}
    `;
    assert.equal(row!.taken_at.toISOString(), row!.created_at.toISOString());
  });
});

describe('copies', () => {
  const scene = (sunX: number) => `
    <svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">
      <rect width="1200" height="900" fill="#4a90d9"/>
      <circle cx="${sunX}" cy="220" r="110" fill="#f6e05e"/>
      <path d="M0 650 Q 300 450 600 640 T 1200 600 V 900 H 0 Z" fill="#3a7d44"/>
      <rect x="820" y="520" width="140" height="160" fill="#744210"/>
    </svg>`;
  const picture = async (sunX: number, width: number, quality: number) => {
    const { default: sharp } = await import('sharp');
    return sharp(Buffer.from(scene(sunX))).resize(width).jpeg({ quality }).toBuffer();
  };

  it('finds the same picture saved twice, the bigger first, and moves albums and favourites to it', async () => {
    const { runJob } = await import('../../src/jobs/handlers.js');
    const big = (await upload(h.app, token, await picture(300, 1200, 92), 'big.jpg')).asset.id;
    const small = (await upload(h.app, token, await picture(300, 500, 40), 'small.jpg')).asset.id;
    const other = (await upload(h.app, token, await picture(800, 1200, 92), 'other.jpg')).asset.id;
    for (const id of [big, small, other]) {
      await runJob('metadata', { assetId: id });
      await runJob('thumbnail', { assetId: id });
    }

    const response = await h.app.inject({ method: 'GET', url: '/api/assets/copies', headers: bearer(token) });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json() as { groups: { id: string }[][]; pending: number };
    const group = body.groups.find((g) => g.some((asset) => [big, small, other].includes(asset.id)));
    assert.deepEqual(
      group?.map((asset) => asset.id),
      [big, small],
    );

    const album = await h.app.inject({
      method: 'POST',
      url: '/api/albums',
      headers: bearer(token),
      payload: { name: 'Trip', assetIds: [small] },
    });
    assert.ok(album.statusCode < 300, album.body);
    const albumId = (album.json() as { id: string }).id;
    await h.sql`UPDATE assets SET is_favorite = true WHERE id = ${small}`;

    const merged = await h.app.inject({
      method: 'POST',
      url: '/api/assets/copies/merge',
      headers: bearer(token),
      payload: { groups: [{ keep: big, remove: [small] }] },
    });
    assert.equal(merged.statusCode, 200, merged.body);
    const [kept] = await h.sql<{ is_favorite: boolean }[]>`SELECT is_favorite FROM assets WHERE id = ${big}`;
    assert.equal(kept?.is_favorite, true);
    const inAlbum = await h.sql`SELECT 1 FROM album_assets WHERE album_id = ${albumId} AND asset_id = ${big}`;
    assert.equal(inAlbum.length, 1, 'the kept photo did not join the album');
  });

  it('will not merge photos that belong to someone else', async () => {
    const mine = (await upload(h.app, token, uniqueBytes())).asset.id;
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/assets/copies/merge',
      headers: bearer(token),
      payload: { groups: [{ keep: mine, remove: ['00000000-0000-4000-8000-000000000000'] }] },
    });
    assert.equal(response.statusCode, 404);
  });
});

describe('stacks', () => {
  const vector = (axis: number, nudgeAxis = -1, nudge = 0): string => {
    const values = Array.from({ length: 512 }, (_, i) => (i === axis ? 1 : i === nudgeAxis ? nudge : 0));
    const length = Math.hypot(...values);
    return `[${values.map((v) => v / length).join(',')}]`;
  };

  it('puts a burst behind its best photo, and lets a photo out for good', async () => {
    const ids = [
      (await upload(h.app, token, uniqueBytes())).asset.id,
      (await upload(h.app, token, uniqueBytes())).asset.id,
      (await upload(h.app, token, uniqueBytes())).asset.id,
    ];
    await h.sql`UPDATE assets SET taken_at = '2021-08-08T08:00:00Z', width = 3000, height = 2000 WHERE id = ${ids[0]!}`;
    await h.sql`UPDATE assets SET taken_at = '2021-08-08T08:00:01Z', width = 4000, height = 3000 WHERE id = ${ids[1]!}`;
    await h.sql`UPDATE assets SET taken_at = '2021-08-08T08:00:02Z', width = 3000, height = 2000 WHERE id = ${ids[2]!}`;
    await h.sql`
      INSERT INTO asset_embeddings (asset_id, embedding, model) VALUES
        (${ids[0]!}, ${vector(7)}::vector, 'test'),
        (${ids[1]!}, ${vector(7, 8, 0.05)}::vector, 'test'),
        (${ids[2]!}, ${vector(7, 9, 0.05)}::vector, 'test')
      ON CONFLICT (asset_id) DO UPDATE SET embedding = EXCLUDED.embedding
    `;

    const stacksOf = async () => {
      const response = await h.app.inject({ method: 'GET', url: '/api/assets/stacks', headers: bearer(token) });
      assert.equal(response.statusCode, 200, response.body);
      const body = response.json() as { available: boolean; stacks: { cover: string; ids: string[] }[] };
      assert.equal(body.available, true);
      return body.stacks.find((stack) => stack.ids.some((id) => ids.includes(id)));
    };

    const stack = await stacksOf();
    assert.equal(stack?.cover, ids[1], 'the biggest photo is not on top');
    assert.deepEqual([...stack!.ids].sort(), [...ids].sort());

    const unstacked = await h.app.inject({
      method: 'POST',
      url: '/api/assets/stacks/unstack',
      headers: bearer(token),
      payload: { ids: [ids[2]] },
    });
    assert.equal(unstacked.statusCode, 200, unstacked.body);
    assert.deepEqual([...(await stacksOf())!.ids].sort(), [ids[0], ids[1]].sort());

    // Lookalikes still sees every photo: unstacking only changes the timeline.
    const lookalikes = await h.app.inject({ method: 'GET', url: '/api/assets/duplicates', headers: bearer(token) });
    const group = (lookalikes.json() as { groups: { id: string }[][] }).groups.find((g) => g.some((a) => ids.includes(a.id)));
    assert.equal(group?.length, 3);
  });
});
