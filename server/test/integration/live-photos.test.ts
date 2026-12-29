import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { bearer, registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

let h: Harness;
let token: string;
let link: typeof import('../../src/services/live-photos.js').linkLivePhoto;

const ID = '5A2C1F0E-7B3D-4E69-8A11-0C9D8E7F6A5B';
const TAKEN = '2024-01-21T18:00:00Z';

before(async () => {
  h = await setup();
  token = (await registerFirstUser(h.app)).accessToken;
  ({ linkLivePhoto: link } = await import('../../src/services/live-photos.js'));
});
after(async () => h.close());

/** Uploads a file and gives it what the metadata job would have read. */
async function add(name: string, { takenAt = TAKEN, durationMs = 2500 } = {}): Promise<string> {
  const { id } = (await upload(h.app, token, uniqueBytes(), name)).asset;
  const video = /mov$/i.test(name);
  await h.sql`
    UPDATE assets SET taken_at = ${new Date(takenAt)}, duration_ms = ${video ? durationMs : null} WHERE id = ${id}
  `;
  return id;
}
const stillOf = async (video: string) =>
  (await h.sql<{ live_photo_id: string | null }[]>`SELECT live_photo_id FROM assets WHERE id = ${video}`)[0]?.live_photo_id;
const get = async (url: string) => (await h.app.inject({ method: 'GET', url, headers: bearer(token) })).json();
const post = async (url: string, payload: object) => {
  const response = await h.app.inject({ method: 'POST', url, headers: bearer(token), payload });
  assert.ok(response.statusCode < 300, response.body);
  return response;
};
const listed = async (query = '') =>
  ((await get(`/api/assets?limit=500${query}`)) as { items: { id: string }[] }).items.map((item) => item.id);

describe('pairing', () => {
  it('joins the halves by identifier, whichever comes first', async () => {
    for (const videoFirst of [true, false]) {
      const id = ID.replace('5A', videoFirst ? 'AA' : 'BB');
      const still = await add(`${id}.HEIC`);
      const video = await add(`other-${id}.MOV`, { takenAt: '2020-01-01T00:00:00Z' });
      for (const half of videoFirst ? [video, still] : [still, video]) {
        // The startup catch-up's own job, still holding its key as it runs.
        await h.sql`INSERT INTO jobs (type, dedupe_key) VALUES ('live-photo', ${`live-photo:${half}`})`;
        await link(half, id);
      }
      assert.equal(await stillOf(video), still);
      const shown = await listed();
      assert.ok(shown.includes(still) && !shown.includes(video));
      const jobs = await h.sql`SELECT 1 FROM jobs WHERE type = 'motion-photo' AND payload->>'assetId' = ${still}`;
      assert.equal(jobs.length, 1);
    }
  });

  it('joins them when both are processed at once', async () => {
    const id = ID.replace('5A', 'CC');
    const [still, video] = [await add('at-once.HEIC'), await add('at-once.MOV')];
    await Promise.all([link(still, id), link(video, id)]);
    assert.equal(await stillOf(video), still);
  });

  it('goes by name, moment and length when the identifier is gone', async () => {
    const still = await add('IMG_1.HEIC');
    const wrong = [
      await add('IMG_2.MOV'),
      await add('IMG_1.MOV', { takenAt: '2024-01-21T18:01:00Z' }),
      await add('IMG_1.MOV', { durationMs: 20_000 }),
    ];
    const right = await add('img_1.mov', { takenAt: '2024-01-21T18:00:02Z' });
    for (const id of [...wrong, still, right]) await link(id, null);
    assert.deepEqual(await Promise.all(wrong.map(stillOf)), [null, null, null]);
    assert.equal(await stillOf(right), still);
  });

  it('gives an edit and its original each their own video', async () => {
    const id = ID.replace('5A', 'DD');
    const stills = [await add('IMG_5.HEIC'), await add('IMG_E5.HEIC')];
    const videos = [await add('IMG_E5.MOV'), await add('IMG_5.MOV')];
    for (const one of [...stills, ...videos]) await link(one, id);
    assert.equal(await stillOf(videos[0]!), stills[1]);
    assert.equal(await stillOf(videos[1]!), stills[0]);
  });

  it('never joins files with different identifiers', async () => {
    const still = await add('IMG_9.HEIC');
    const video = await add('IMG_9.MOV');
    await link(still, ID.replace('5A', 'E1'));
    await link(video, ID.replace('5A', 'E2'));
    assert.equal(await stillOf(video), null);
  });
});

describe('a joined Live Photo', () => {
  it('downloads whole when asked, and as its still otherwise', async () => {
    const id = ID.replace('5A', 'F1');
    const [still, video] = [await add('take home.HEIC'), await add('take home.MOV')];
    const download = (url: string) => h.app.inject({ method: 'GET', url, headers: bearer(token) });
    const whole = `/api/assets/${still}/original?download=true&live=true`;

    // Not joined yet: an ordinary photo, sent as it is.
    const plain = await download(whole);
    assert.match(String(plain.headers['content-disposition']), /take home\.HEIC/);

    await link(still, id);
    await link(video, id);
    const zip = await download(whole);
    assert.equal(zip.statusCode, 200);
    assert.equal(zip.headers['content-type'], 'application/zip');
    assert.match(String(zip.headers['content-disposition']), /take home\.zip/);
    const clip = await download(`/api/assets/${video}/original`);
    assert.ok(zip.rawPayload.includes(plain.rawPayload) && zip.rawPayload.includes(clip.rawPayload));
    assert.deepEqual((await download(`/api/assets/${still}/original?download=true`)).rawPayload, plain.rawPayload);
  });

  it('moves the albums its video was in, and is trashed, restored and deleted whole', async () => {
    const id = ID.replace('5A', 'F0');
    const still = await add('whole.HEIC');
    const video = await add('whole.MOV');
    const album = (await post('/api/albums', { name: 'Trip', assetIds: [video] })).json() as { id: string };
    await link(video, id);
    await link(still, id);

    const inAlbum = async () => (await get(`/api/albums/${album.id}/assets`)).items.map((item: { id: string }) => item.id);
    assert.deepEqual(await inAlbum(), [still]);
    assert.equal((await get(`/api/albums/${album.id}`)).assetCount, 1);

    // Someone holding on to the video's id still gets the photo.
    const second = (await post('/api/albums', { name: 'Two' })).json() as { id: string };
    await post(`/api/albums/${second.id}/assets`, { assetIds: [video, still] });
    assert.equal((await get(`/api/albums/${second.id}`)).assetCount, 1);

    const inTrash = async () =>
      (await h.sql`SELECT id FROM assets WHERE id IN (${still}, ${video}) AND deleted_at IS NOT NULL`).length;
    await post('/api/assets/delete', { ids: [still] });
    assert.equal(await inTrash(), 2);
    assert.deepEqual((await listed('&trashed=true')).filter((one) => one === still || one === video), [still]);
    await post('/api/assets/restore', { ids: [still] });
    assert.equal(await inTrash(), 0);
    // Uploading only the video again brings back both.
    await post('/api/assets/delete', { ids: [still] });
    await h.sql`UPDATE assets SET deleted_at = NULL WHERE id = ${video}`;
    assert.equal(await inTrash(), 0);

    await post('/api/assets/delete', { ids: [still], permanent: true });
    assert.equal((await h.sql`SELECT 1 FROM assets WHERE id IN (${still}, ${video})`).length, 0);
  });
});
