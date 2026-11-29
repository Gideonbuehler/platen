import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import type { PersonMergeSuggestion } from '@platen/shared';
import { bearer, createUser, registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

let h: Harness;
let token: string;
let ownerId: string;

before(async () => {
  h = await setup();
  const admin = await registerFirstUser(h.app);
  token = admin.accessToken;
  ownerId = admin.user.id;
});

after(async () => {
  await h.close();
});

/** A 512-dimension unit-ish vector pointing mostly along `axis`, nudged by `jitter`. */
function embedding(axis: number, jitter = 0): string {
  const v = Array.from({ length: 512 }, (_, i) => (i === axis ? 1 : 0) + (i === (axis + 1) % 512 ? jitter : 0));
  return `[${v.join(',')}]`;
}

async function person(name: string | null, axis: number, jitter: number): Promise<string> {
  const [row] = await h.sql<{ id: string }[]>`
    INSERT INTO people (owner_id, name) VALUES (${ownerId}, ${name}) RETURNING id
  `;
  // Two faces each: enough to clear the default FACE_MIN_CLUSTER_SIZE.
  for (let i = 0; i < 2; i++) {
    const asset = (await upload(h.app, token, uniqueBytes())).asset.id;
    await h.sql`
      INSERT INTO faces (asset_id, person_id, bbox_x, bbox_y, bbox_w, bbox_h, embedding)
      VALUES (${asset}, ${row!.id}, 0.1, 0.1, 0.2, 0.2, ${embedding(axis, jitter + i * 0.01)}::vector)
    `;
  }
  return row!.id;
}

const suggestions = async (as = token) => {
  const response = await h.app.inject({ method: 'GET', url: '/api/people/suggestions', headers: bearer(as) });
  assert.equal(response.statusCode, 200, response.body);
  return response.json() as PersonMergeSuggestion[];
};

describe('suggested merges', () => {
  let lookalikeA: string;
  let lookalikeB: string;

  it('suggests two groups whose faces look alike, keeping the named one', async () => {
    lookalikeA = await person(null, 10, 0.05);
    lookalikeB = await person('Sam', 10, 0.1);
    await person(null, 200, 0); // someone else entirely
    // Alike, but already given different names: not suggested.
    await person('Ann', 300, 0);
    await person('Bea', 300, 0.05);

    const found = await suggestions();
    assert.equal(found.length, 1, JSON.stringify(found));
    assert.equal(found[0]!.keep.id, lookalikeB, 'the named person is kept');
    assert.equal(found[0]!.merge.id, lookalikeA);
    assert.ok(found[0]!.similarity > 0.9);
  });

  it('stops suggesting a pair marked "not the same"', async () => {
    const dismissed = await h.app.inject({
      method: 'POST',
      url: '/api/people/suggestions/dismiss',
      headers: bearer(token),
      payload: { personIds: [lookalikeA, lookalikeB] },
    });
    assert.equal(dismissed.statusCode, 204, dismissed.body);
    assert.deepEqual(await suggestions(), []);
  });

  it('keeps one person’s suggestions to themselves', async () => {
    const other = await createUser(h.app, token, 'other@example.com');
    assert.deepEqual(await suggestions(other.accessToken), []);
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/people/suggestions/dismiss',
      headers: bearer(other.accessToken),
      payload: { personIds: [lookalikeA, lookalikeB] },
    });
    assert.equal(response.statusCode, 404);
  });
});
