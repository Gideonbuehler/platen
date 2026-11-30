import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { bearer, registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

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

/** A person, with a face in each of these photos. */
async function personIn(name: string, assetIds: string[]): Promise<string> {
  const [person] = await h.sql<{ id: string }[]>`
    INSERT INTO people (owner_id, name) VALUES (${userId}, ${name}) RETURNING id
  `;
  for (const assetId of assetIds) {
    await h.sql`
      INSERT INTO faces (asset_id, person_id, bbox_x, bbox_y, bbox_w, bbox_h)
      VALUES (${assetId}, ${person!.id}, 0.1, 0.1, 0.2, 0.2)
    `;
  }
  return person!.id;
}

describe('groups of people', () => {
  it('show photos with any of them, or only with all of them together', async () => {
    const [both, onlyAnna, onlyBen, neither] = await Promise.all(
      [1, 2, 3, 4].map(async () => (await upload(h.app, token, uniqueBytes())).asset.id),
    );
    const anna = await personIn('Anna', [both!, onlyAnna!]);
    const ben = await personIn('Ben', [both!, onlyBen!]);

    const created = await h.app.inject({
      method: 'POST',
      url: '/api/groups',
      headers: bearer(token),
      payload: { name: 'Family', personIds: [anna, ben] },
    });
    assert.equal(created.statusCode, 201, created.body);
    const group = created.json() as { id: string; assetCount: number; people: { name: string }[] };
    assert.equal(group.assetCount, 3);
    assert.deepEqual(group.people.map((p) => p.name), ['Anna', 'Ben']);

    const photos = async () => {
      const response = await h.app.inject({ method: 'GET', url: `/api/groups/${group.id}/assets`, headers: bearer(token) });
      assert.equal(response.statusCode, 200, response.body);
      return (response.json() as { items: { id: string }[] }).items.map((a) => a.id).sort();
    };
    assert.deepEqual(await photos(), [both, onlyAnna, onlyBen].sort());
    assert.ok(!(await photos()).includes(neither!));

    const together = await h.app.inject({
      method: 'PATCH',
      url: `/api/groups/${group.id}`,
      headers: bearer(token),
      payload: { matchAll: true, name: 'Anna and Ben' },
    });
    assert.equal(together.statusCode, 200, together.body);
    assert.equal((together.json() as { name: string }).name, 'Anna and Ben');
    assert.deepEqual(await photos(), [both]);
  });

  it('keep a person who is merged into another, as the one they became', async () => {
    const photo = (await upload(h.app, token, uniqueBytes())).asset.id;
    const kept = await personIn('Cara', [photo]);
    const merged = await personIn('Cara again', [photo]);
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/groups',
      headers: bearer(token),
      payload: { name: 'Friends', personIds: [merged] },
    });
    const groupId = (created.json() as { id: string }).id;

    const merge = await h.app.inject({
      method: 'POST',
      url: `/api/people/${kept}/merge`,
      headers: bearer(token),
      payload: { personIds: [merged] },
    });
    assert.equal(merge.statusCode, 200, merge.body);

    const group = await h.app.inject({ method: 'GET', url: `/api/groups/${groupId}`, headers: bearer(token) });
    assert.deepEqual((group.json() as { people: { id: string }[] }).people.map((p) => p.id), [kept]);
  });

  it('say how many of the group are in each photo, counting each person once', async () => {
    const [all, two, one, twice] = await Promise.all(
      [1, 2, 3, 4].map(async () => (await upload(h.app, token, uniqueBytes())).asset.id),
    );
    const dee = await personIn('Dee', [all!, two!, one!]);
    const eli = await personIn('Eli', [all!, two!]);
    const fay = await personIn('Fay', [all!]);
    // Two faces of the same person in one photo are still one of the group.
    await personIn('Gus', []);
    await h.sql`
      INSERT INTO faces (asset_id, person_id, bbox_x, bbox_y, bbox_w, bbox_h)
      VALUES (${twice!}, ${dee}, 0.1, 0.1, 0.2, 0.2), (${twice!}, ${dee}, 0.5, 0.5, 0.2, 0.2)
    `;

    const created = await h.app.inject({
      method: 'POST',
      url: '/api/groups',
      headers: bearer(token),
      payload: { name: 'Trio', personIds: [dee, eli, fay] },
    });
    const groupId = (created.json() as { id: string }).id;
    const response = await h.app.inject({ method: 'GET', url: `/api/groups/${groupId}/assets`, headers: bearer(token) });
    const counts = Object.fromEntries(
      (response.json() as { items: { id: string; groupPeople: number }[] }).items.map((a) => [a.id, a.groupPeople]),
    );
    assert.deepEqual(counts, { [all!]: 3, [two!]: 2, [one!]: 1, [twice!]: 1 });
  });

  it('refuse people from another library', async () => {
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/groups',
      headers: bearer(token),
      payload: { name: 'Strangers', personIds: ['00000000-0000-4000-8000-000000000000'] },
    });
    assert.equal(response.statusCode, 400);
  });
});
