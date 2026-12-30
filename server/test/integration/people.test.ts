import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import type { Face, Person } from '@platen/shared';
import { bearer, createUser, registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

let h: Harness;
let token: string;
let stranger: string;
let personId: string;
let faces: string[];

const call = (method: 'GET' | 'PATCH' | 'POST', url: string, as: string, payload?: object) =>
  h.app.inject({ method, url, headers: bearer(as), ...(payload ? { payload } : {}) });
const person = async () => (await call('GET', `/api/people/${personId}`, token)).json<Person>();
const listed = async () => (await call('GET', `/api/people/${personId}/faces`, token)).json<Face[]>().map((f) => f.id);

before(async () => {
  h = await setup();
  const admin = await registerFirstUser(h.app);
  token = admin.accessToken;
  stranger = (await createUser(h.app, token, 'robin@example.com')).accessToken;
  const [row] = await h.sql<{ id: string }[]>`
    INSERT INTO people (owner_id, name) VALUES (${admin.user.id}, 'Anna') RETURNING id
  `;
  personId = row!.id;
  faces = [];
  for (const score of [0.9, 0.8, 0.7]) {
    const { asset } = await upload(h.app, token, uniqueBytes());
    const [face] = await h.sql<{ id: string }[]>`
      INSERT INTO faces (asset_id, person_id, bbox_x, bbox_y, bbox_w, bbox_h, score, thumb_path)
      VALUES (${asset.id}, ${personId}, 0.1, 0.1, 0.2, 0.2, ${score}, 'x.webp') RETURNING id
    `;
    faces.push(face!.id);
  }
});

after(async () => {
  await h.close();
});

describe('a person’s picture', () => {
  it('is picked from their faces, and stays', async () => {
    assert.deepEqual((await listed()).sort(), [...faces].sort());
    assert.equal((await person()).coverFaceId, faces[0]);

    const changed = await call('PATCH', `/api/people/${personId}`, token, { coverFaceId: faces[2] });
    assert.equal(changed.statusCode, 200, changed.body);
    const { refreshCoverFaces } = await import('../../src/services/clustering.js');
    const [row] = await h.sql<{ owner_id: string }[]>`SELECT owner_id FROM people WHERE id = ${personId}`;
    await refreshCoverFaces(row!.owner_id);
    assert.equal((await person()).coverFaceId, faces[2]);
  });

  it('is nobody else’s to see or change', async () => {
    assert.equal((await call('GET', `/api/people/${personId}/faces`, stranger)).statusCode, 403);
    assert.equal((await call('PATCH', `/api/people/${personId}`, stranger, { coverFaceId: faces[1] })).statusCode, 403);
  });

  it('is not offered out of a photo in the Secure folder or the trash', async () => {
    await h.sql`UPDATE assets SET is_locked = true WHERE id = (SELECT asset_id FROM faces WHERE id = ${faces[0]!})`;
    await h.sql`UPDATE assets SET deleted_at = now() WHERE id = (SELECT asset_id FROM faces WHERE id = ${faces[1]!})`;
    assert.deepEqual(await listed(), [faces[2]]);
    assert.equal((await person()).assetCount, 1);
    await h.sql`UPDATE assets SET is_locked = false, deleted_at = NULL`;
  });

  it('goes back to one of their own when the picked face turns out to be someone else', async () => {
    assert.equal((await call('POST', `/api/people/faces/${faces[2]}/detach`, token)).statusCode, 200);
    assert.equal((await person()).coverFaceId, faces[0]);
  });
});

describe('photos that are not of a person', () => {
  const reassign = (assetIds: string[], to: object | null, as = token) =>
    call('POST', `/api/people/${personId}/reassign`, as, { assetIds, to });
  const photosOf = async (id: string) =>
    (await call('GET', `/api/people/${id}/assets`, token)).json<{ items: { id: string }[] }>().items.map((a) => a.id).sort();
  const personOf = async (faceId: string) =>
    (await h.sql<{ person_id: string }[]>`SELECT person_id FROM faces WHERE id = ${faceId}`)[0]!.person_id;
  let photos: string[];

  before(async () => {
    await h.sql`UPDATE faces SET person_id = ${personId}`;
    photos = (await h.sql<{ asset_id: string }[]>`
      SELECT asset_id FROM faces WHERE id = ANY(${faces}::uuid[]) ORDER BY score DESC
    `).map((row) => row.asset_id);
  });

  it('go to someone new, several at once', async () => {
    const response = await reassign([photos[0]!, photos[1]!], { name: 'Ben' });
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), { moved: 2 });
    const ben = await personOf(faces[0]!);
    assert.equal((await call('GET', `/api/people/${ben}`, token)).json<Person>().name, 'Ben');
    assert.deepEqual(await photosOf(ben), [photos[0], photos[1]].sort());
    assert.deepEqual(await photosOf(personId), [photos[2]]);
  });

  it('go to someone known, and are not suggested back', async () => {
    const ben = await personOf(faces[0]!);
    assert.equal((await reassign([photos[2]!], { personId: ben })).statusCode, 200);
    assert.equal((await photosOf(ben)).length, 3);
    // Named, so still there with nothing left.
    assert.equal((await person()).assetCount, 0);
    const [pair] = await h.sql`SELECT 1 FROM person_merge_dismissals WHERE ${ben} IN (person_a::text, person_b::text)`;
    assert.ok(pair);
  });

  it('or just away, each on its own, the photos untouched', async () => {
    await h.sql`UPDATE faces SET person_id = ${personId}`;
    assert.deepEqual((await reassign([photos[0]!, photos[1]!], null)).json(), { moved: 2 });
    const [a, b] = [await personOf(faces[0]!), await personOf(faces[1]!)];
    assert.equal(new Set([a, b, personId]).size, 3);
    assert.equal((await call('GET', `/api/assets/${photos[0]}`, token)).statusCode, 200);
    // One-off faces are kept out of People.
    const shown = (await call('GET', '/api/people', token)).json<Person[]>().map((p) => p.id);
    assert.ok(!shown.includes(a) && !shown.includes(b));
  });

  it('only with one’s own people', async () => {
    assert.equal((await reassign([photos[2]!], null, stranger)).statusCode, 403);
    assert.equal((await reassign([photos[2]!], { personId })).statusCode, 400);
    const [other] = await h.sql<{ id: string }[]>`
      INSERT INTO people (owner_id, name) SELECT id, 'Theirs' FROM users WHERE email = 'robin@example.com' RETURNING id
    `;
    assert.equal((await reassign([photos[2]!], { personId: other!.id })).statusCode, 403);
    assert.deepEqual(await photosOf(personId), [photos[2]]);
  });
});
