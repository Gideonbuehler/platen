import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { bearer, createUser, registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

let h: Harness;
let owner: { token: string; id: string };
let member: { token: string; id: string };
let sql: typeof import('../../src/db/index.js').sql;
const PASSWORD = 'correct horse battery';
// As createUser sets it.
const MEMBER_PASSWORD = 'correct-horse';

const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, as: { token: string }, payload?: unknown, unlock?: string) => {
  const response = await h.app.inject({
    method,
    url,
    // Not the limit on requests from one address, which is not what is tested here.
    remoteAddress: `10.9.${(requests >> 8) & 255}.${requests++ & 255}`,
    headers: { ...bearer(as.token), ...(unlock ? { 'x-platen-unlock': unlock } : {}) },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.statusCode, text: response.body, headers: response.headers, json: response.body && response.headers['content-type']?.includes('json') ? (response.json() as any) : null };
};
const newPhoto = async (as = owner) => (await upload(h.app, as.token, uniqueBytes())).asset.id;
const newAlbum = async (name: string, assetIds: string[]) =>
  (await call('POST', '/api/albums', owner, { name, assetIds })).json.id as string;
const lock = async (id: string, as = owner) => {
  // The PIN is chosen with the first album locked, and is the same for the rest.
  const { length } = (await call('GET', '/api/albums/pin', as)).json;
  const { status, json, text } = await call('PUT', `/api/albums/${id}/lock`, as, length ? {} : { pin: '4711' });
  assert.equal(status, 200, text);
  return json.token as string;
};
let requests = 0;

/** Every way the owner has of coming across a photo without a password. */
const listings = async (id: string): Promise<string[]> => {
  const seen: string[] = [];
  const month = 'month=6&day=15';
  for (const url of [
    '/api/assets', '/api/assets?archived=true', '/api/assets?favorite=true', '/api/assets?trashed=true',
    '/api/assets/places', '/api/assets/copies', '/api/assets/duplicates', '/api/assets/stacks',
    `/api/assets/memories?${month}`, '/api/search/metadata?q=.', '/api/people', '/api/albums', '/api/shares',
  ]) {
    const { status, text } = await call('GET', url, owner);
    assert.equal(status, 200, `${url}: ${text}`);
    if (text.includes(id)) seen.push(url);
  }
  if ((await call('POST', '/api/assets/lookup', owner, { ids: [id] })).text.includes(id)) seen.push('lookup');
  return seen;
};
const byId = async (id: string, as = owner, unlock?: string) => {
  const statuses: number[] = [];
  for (const path of ['', '/thumbnail', '/preview', '/original', '/motion']) {
    statuses.push((await call('GET', `/api/assets/${id}${path}`, as, undefined, unlock)).status);
  }
  return statuses;
};
const refused = (statuses: number[], code: number) => assert.deepEqual([...new Set(statuses)], [code]);

before(async () => {
  h = await setup();
  ({ sql } = await import('../../src/db/index.js'));
  const admin = await registerFirstUser(h.app);
  owner = { token: admin.accessToken, id: admin.user.id };
  const { hashPassword } = await import('../../src/services/auth.js');
  await sql`UPDATE users SET password_hash = ${await hashPassword(PASSWORD)} WHERE id = ${owner.id}`;
  const other = await createUser(h.app, owner.token, 'member@example.com');
  member = { token: other.accessToken, id: other.user.id };
});
after(async () => {
  await h.close();
});

describe('a locked album', () => {
  let photo: string;
  let album: string;
  let unlock: string;

  before(async () => {
    photo = await newPhoto();
    await sql`UPDATE assets SET taken_at = '2020-06-15T12:00:00Z', is_favorite = true WHERE id = ${photo}`;
    await sql`INSERT INTO asset_exif (asset_id, latitude, longitude) VALUES (${photo}, 1, 1)
              ON CONFLICT (asset_id) DO UPDATE SET latitude = 1, longitude = 1`;
    album = await newAlbum('Private', [photo]);
    assert.ok((await listings(photo)).length >= 5);
    unlock = await lock(album);
  });

  it('takes its photos out of everywhere else', async () => {
    assert.deepEqual(await listings(photo), []);
    refused(await byId(photo), 423);
  });

  it('shows no more than its name', async () => {
    const { json } = await call('GET', `/api/albums/${album}`, owner);
    assert.deepEqual([json.name, json.locked, json.assetCount, json.coverAssetId, json.coverThumbhash], ['Private', true, 0, null, null]);
    for (const path of ['assets', 'activity', `assets/${photo}/social`]) {
      assert.equal((await call('GET', `/api/albums/${album}/${path}`, owner)).status, 423, path);
    }
  });

  it('opens with its password only', async () => {
    assert.equal((await call('POST', `/api/albums/${album}/unlock`, owner, { password: 'wrong' })).status, 403);
    const { json } = await call('POST', `/api/albums/${album}/unlock`, owner, { password: '4711' });
    const list = await call('GET', `/api/albums/${album}/assets`, owner, undefined, json.token);
    assert.deepEqual(list.json.items.map((item: { id: string }) => item.id), [photo]);
    assert.equal((await call('GET', `/api/albums/${album}`, owner, undefined, json.token)).json.assetCount, 1);
    const original = await call('GET', `/api/assets/${photo}/original`, owner, undefined, json.token);
    assert.deepEqual([original.status, original.headers['cache-control']], [200, 'private, no-store']);
    assert.equal((await h.app.inject({ url: `/api/assets/${photo}/original?token=${owner.token}&unlock=${json.token}` })).statusCode, 200);
  });

  it('cannot be got round by changing, deleting or emptying it', async () => {
    for (const [method, path, body] of [
      ['DELETE', '', undefined], ['PATCH', '', { name: 'x' }], ['DELETE', '/assets', { assetIds: [photo] }],
      ['DELETE', '/lock', {}], ['PUT', '/lock', {}],
    ] as const) {
      assert.equal((await call(method, `/api/albums/${album}${path}`, owner, body)).status, 423, method + path);
    }
    assert.equal((await call('PATCH', `/api/assets/${photo}`, owner, { isFavorite: false })).status, 404);
    await call('POST', '/api/assets/delete', owner, { ids: [photo], permanent: true });
    assert.equal((await sql`SELECT 1 FROM assets WHERE id = ${photo}`).length, 1);
  });

  it('asks the people it is shared with too, and only they can answer', async () => {
    assert.equal((await call('PUT', '/api/albums/pin', member, { pin: '20202', accountPassword: MEMBER_PASSWORD })).status, 204);
    const denied = await call('POST', `/api/albums/${album}/unlock`, member, { password: '20202' });
    assert.equal(denied.status, 403);
    const { email } = (await sql<{ email: string }[]>`SELECT email FROM users WHERE id = ${member.id}`)[0]!;
    assert.equal((await call('POST', `/api/albums/${album}/share`, owner, { email }, unlock)).status, 200);
    refused(await byId(photo, member), 403);
    assert.equal((await call('GET', `/api/albums/${album}/assets`, member)).status, 423);
    // The owner's token is the owner's.
    assert.equal((await call('GET', `/api/albums/${album}/assets`, member, undefined, unlock)).status, 423);
    const { json } = await call('POST', `/api/albums/${album}/unlock`, member, { password: '20202' });
    assert.equal((await call('GET', `/api/assets/${photo}/original`, member, undefined, json.token)).status, 200);
    // And no longer once they are out of the album.
    await call('DELETE', `/api/albums/${album}/share/${member.id}`, owner);
    refused(await byId(photo, member, json.token), 403);
  });

  it('takes adding while locked, and hides what is added', async () => {
    const more = await newPhoto();
    assert.equal((await call('POST', `/api/albums/${album}/assets`, owner, { assetIds: [more] })).json.added, 1);
    assert.deepEqual(await listings(more), []);
    await call('DELETE', `/api/albums/${album}/assets`, owner, { assetIds: [more] }, unlock);
    assert.ok((await listings(more)).includes('/api/assets'));
  });

  it('hides a photo in the open albums it is also in, as cover too', async () => {
    const other = await newPhoto();
    const open = await newAlbum('Open', [photo]);
    await call('POST', `/api/albums/${open}/assets`, owner, { assetIds: [other] });
    await sql`UPDATE albums SET cover_asset_id = ${photo} WHERE id = ${open}`;
    const { json } = await call('GET', `/api/albums/${open}`, owner);
    assert.deepEqual([json.assetCount, json.coverAssetId], [1, other]);
    assert.ok(!(await call('GET', `/api/albums/${open}/assets`, owner)).text.includes(photo));
  });

  it('closes public links, and makes no new ones', async () => {
    const shot = await newPhoto();
    const shared = await newAlbum('Shared', [shot]);
    const key = (await call('POST', '/api/shares', owner, { albumId: shared })).json.key as string;
    assert.equal((await h.app.inject(`/api/public/${key}`)).statusCode, 200);
    await lock(shared);
    for (const path of ['', '/info', `/asset/${shot}/original`]) {
      assert.equal((await h.app.inject(`/api/public/${key}${path}`)).statusCode, 404, path);
    }
    assert.equal((await call('POST', '/api/shares', owner, { albumId: shared })).status, 400);
    assert.equal((await call('POST', '/api/shares', owner, { assetId: shot })).status, 400);
  });

  it('changes its PIN with the old one or the account password, which ends old unlocks', async () => {
    const change = (body: object) => call('PUT', '/api/albums/pin', owner, body);
    assert.equal((await change({ pin: '9999' })).status, 403);
    assert.equal((await change({ pin: '9999', accountPassword: 'nope' })).status, 403);
    assert.equal((await change({ pin: '9999', currentPin: '0000' })).status, 403);
    assert.equal((await change({ pin: '9999', accountPassword: PASSWORD })).status, 204);
    assert.equal((await call('GET', `/api/albums/${album}/assets`, owner, undefined, unlock)).status, 423);
    assert.equal((await change({ pin: '4711', currentPin: '9999' })).status, 204);
    const opened = await call('POST', `/api/albums/${album}/unlock`, owner, { password: '4711' });
    assert.equal((await call('DELETE', `/api/albums/${album}/lock`, owner, {}, opened.json.token)).status, 204);
    assert.ok((await listings(photo)).includes('/api/assets'));
  });

  it('stops listening after too many guesses, over all the albums together', async () => {
    const made = await createUser(h.app, owner.token, 'guesser@example.com');
    const guesser = { token: made.accessToken, id: made.user.id };
    const albums: string[] = [];
    for (const name of ['One', 'Two']) {
      const id = (await call('POST', '/api/albums', guesser, { name })).json.id;
      await lock(id, guesser);
      albums.push(id);
    }
    for (let i = 0; i < 10; i++) {
      assert.equal((await call('POST', `/api/albums/${albums[i % 2]}/unlock`, guesser, { password: `000${i}` })).status, 403);
    }
    assert.equal((await call('POST', `/api/albums/${albums[0]}/unlock`, guesser, { password: '4711' })).status, 429);
  });
});

describe('the secure folder', () => {
  let photo: string;
  let album: string;
  let unlock: string;

  it('takes a photo out of everything, albums included', async () => {
    photo = await newPhoto();
    album = await newAlbum('Was in here', [photo]);
    assert.equal((await call('POST', '/api/secure/add', owner, { ids: [photo] })).json.moved, 1);
    assert.deepEqual(await listings(photo), []);
    refused(await byId(photo), 423);
    assert.equal((await call('GET', `/api/albums/${album}`, owner)).json.assetCount, 0);
    // Nor does it get back into one.
    await call('POST', `/api/albums/${album}/assets`, owner, { assetIds: [photo] });
    assert.deepEqual((await call('GET', `/api/albums/${album}/assets`, owner)).json.items, []);
  });

  it('opens with the account password', async () => {
    assert.equal((await call('GET', '/api/secure', owner)).status, 423);
    assert.equal((await call('POST', '/api/secure/unlock', owner, { password: '4711' })).status, 403);
    unlock = (await call('POST', '/api/secure/unlock', owner, { password: PASSWORD })).json.token;
    const { json } = await call('GET', '/api/secure', owner, undefined, unlock);
    assert.deepEqual(json.items.map((item: { id: string }) => item.id), [photo]);
    assert.equal((await call('GET', `/api/assets/${photo}/original`, owner, undefined, unlock)).status, 200);
    // An unlock token is no sign-in.
    assert.equal((await h.app.inject({ url: '/api/secure', headers: { ...bearer(unlock), 'x-platen-unlock': unlock } })).statusCode, 401);
  });

  it('is nobody else\'s', async () => {
    refused(await byId(photo, member), 403);
    refused(await byId(photo, member, unlock), 403);
    assert.equal((await call('POST', '/api/secure/add', member, { ids: [await newPhoto()] })).json.moved, 0);
  });

  it('keeps deleted photos in a trash of its own', async () => {
    await call('POST', '/api/assets/delete', owner, { ids: [photo] }, unlock);
    assert.deepEqual(await listings(photo), []);
    assert.equal((await call('GET', '/api/secure?trashed=true', owner, undefined, unlock)).json.items[0].id, photo);
    await call('POST', '/api/assets/restore', owner, { ids: [photo] }, unlock);
    assert.equal((await call('GET', '/api/secure', owner, undefined, unlock)).json.items.length, 1);
  });

  it('covers both halves of a Live Photo, whichever comes when', async () => {
    const [still, video] = [await newPhoto(), await newPhoto()];
    await sql`UPDATE assets SET live_photo_id = ${still} WHERE id = ${video}`;
    await call('POST', '/api/secure/add', owner, { ids: [still] });
    refused(await byId(video), 423);
    await call('POST', '/api/secure/remove', owner, { ids: [still] }, unlock);
    const [row] = await sql`SELECT in_secure, is_locked FROM assets WHERE id = ${video}`;
    assert.deepEqual({ ...row }, { in_secure: false, is_locked: false });
  });

  it('gives photos back, only when open', async () => {
    assert.equal((await call('POST', '/api/secure/remove', owner, { ids: [photo] })).status, 423);
    assert.equal((await call('POST', '/api/secure/remove', owner, { ids: [photo] }, unlock)).json.moved, 1);
    assert.ok((await listings(photo)).includes('/api/assets'));
  });
});

it('a hidden cover locks nothing', async () => {
  const photo = await newPhoto();
  const album = await newAlbum('Surprise', [photo]);
  const { json } = await call('PATCH', `/api/albums/${album}`, owner, { coverHidden: true });
  assert.deepEqual([json.coverHidden, json.locked, json.coverAssetId, json.assetCount], [true, false, null, 1]);
  assert.ok((await listings(photo)).includes('/api/assets'));
});

describe('the PIN for locked albums', () => {
  it('is one for all of them, and everyone in a shared one has their own', async () => {
    const photo = await newPhoto();
    const shared = await newAlbum('Shared', [photo]);
    const other = await newAlbum('Other', [await newPhoto()]);
    await call('POST', `/api/albums/${shared}/share`, owner, { email: 'member@example.com', canEdit: true });
    await lock(shared);
    await lock(other);
    for (const id of [shared, other]) {
      assert.equal((await call('POST', `/api/albums/${id}/unlock`, owner, { password: '4711' })).status, 200);
    }
    assert.equal((await call('GET', `/api/albums/${shared}/assets`, member)).status, 423);
    // Someone new to it has to choose a PIN, with their account password.
    await sql`UPDATE users SET album_pin_hash = NULL, album_pin_length = NULL WHERE id = ${member.id}`;
    const seen = async () => (await call('GET', `/api/albums/${shared}`, member)).json;
    assert.deepEqual([(await seen()).needsPin, (await seen()).pinLength], [true, null]);
    assert.equal((await call('POST', `/api/albums/${shared}/unlock`, member, { password: '4711' })).status, 400);
    assert.equal((await call('PUT', '/api/albums/pin', member, { pin: '55555' })).status, 403);
    assert.equal((await call('PUT', '/api/albums/pin', member, { pin: '55555', accountPassword: MEMBER_PASSWORD })).status, 204);
    assert.deepEqual([(await seen()).needsPin, (await seen()).pinLength], [false, 5]);
    // Theirs opens it for them, and the owner's does not.
    assert.equal((await call('POST', `/api/albums/${shared}/unlock`, member, { password: '4711' })).status, 403);
    const { json } = await call('POST', `/api/albums/${shared}/unlock`, member, { password: '55555' });
    const look = () => call('GET', `/api/albums/${shared}/assets`, member, undefined, json.token);
    assert.ok((await look()).text.includes(photo));
    assert.equal((await call('POST', `/api/albums/${shared}/unlock`, owner, { password: '55555' })).status, 403);
    assert.equal((await call('POST', `/api/albums/${other}/unlock`, member, { password: '55555' })).status, 403);

    assert.equal((await call('PUT', '/api/albums/pin', owner, { pin: '654321', currentPin: '4711' })).status, 204);
    for (const id of [shared, other]) {
      assert.equal((await call('POST', `/api/albums/${id}/unlock`, owner, { password: '4711' })).status, 403);
      assert.equal((await call('POST', `/api/albums/${id}/unlock`, owner, { password: '654321' })).status, 200);
    }
    assert.deepEqual((await call('GET', '/api/albums/pin', owner)).json, { length: 6 });
    // The owner changing theirs is nothing to the others; changing one's own ends one's unlocks.
    assert.equal((await look()).status, 200);
    await call('PUT', '/api/albums/pin', member, { pin: '66666', currentPin: '55555' });
    assert.equal((await look()).status, 423);
    assert.equal((await call('PUT', '/api/albums/pin', owner, { pin: '4711', currentPin: '654321' })).status, 204);
  });

  it('takes what others add to a shared one out of their Photos too, while they are in it', async () => {
    const shared = await newAlbum('Together', []);
    await call('POST', `/api/albums/${shared}/share`, owner, { email: 'member@example.com', canEdit: true });
    await lock(shared);
    const [photo, before] = [await newPhoto(member), await newPhoto(member)];
    const inPhotos = async (id: string) => (await call('GET', '/api/assets', member)).text.includes(id);
    assert.equal(await inPhotos(photo), true);
    assert.equal((await call('POST', `/api/albums/${shared}/assets`, member, { assetIds: [photo] })).json.added, 1);
    assert.equal(await inPhotos(photo), false);
    refused(await byId(photo, member), 423);
    // In the album, for both, each with their own PIN; and theirs still to take out.
    const opened = async (as: typeof owner, password: string) =>
      (await call('POST', `/api/albums/${shared}/unlock`, as, { password })).json.token as string;
    const theirs = await opened(member, '66666');
    const owners = await opened(owner, '4711');
    for (const [as, token] of [[member, theirs], [owner, owners]] as const) {
      assert.ok((await call('GET', `/api/albums/${shared}/assets`, as, undefined, token)).text.includes(photo));
      assert.equal((await call('GET', `/api/assets/${photo}/original`, as, undefined, token)).status, 200);
    }
    assert.equal((await call('DELETE', `/api/albums/${shared}/assets`, member, { assetIds: [photo] }, theirs)).status, 204);
    assert.equal(await inPhotos(photo), true);

    // Locked and unlocked by the owner, and left: never out of its owner's reach.
    await call('POST', `/api/albums/${shared}/assets`, member, { assetIds: [photo, before] });
    assert.equal(await inPhotos(before), false);
    await call('DELETE', `/api/albums/${shared}/share/${member.id}`, member);
    assert.deepEqual([await inPhotos(photo), await inPhotos(before)], [true, true]);
    await call('POST', `/api/albums/${shared}/share`, owner, { email: 'member@example.com', canEdit: true }, owners);
    assert.equal(await inPhotos(photo), false);
    assert.equal((await call('DELETE', `/api/albums/${shared}`, owner, { pin: '4711' })).status, 204);
    assert.equal(await inPhotos(photo), true);
  });

  it('is 4 to 6 digits', async () => {
    for (const pin of ['123', '1234567', 'abcd', '12a4', '12 34']) {
      assert.equal((await call('PUT', '/api/albums/pin', owner, { pin, currentPin: '4711' })).status, 400, pin);
    }
    const album = await newAlbum('Second', []);
    assert.equal((await call('PUT', `/api/albums/${album}/lock`, owner, { pin: '1234' })).status, 400, 'one is chosen already');
    assert.equal((await call('PUT', `/api/albums/${await newAlbum('First', [])}/lock`, member, {})).status, 403);
  });

  it('is asked for again to delete a locked album, open or not', async () => {
    const album = await newAlbum('Going', [await newPhoto()]);
    const token = await lock(album);
    assert.equal((await call('DELETE', `/api/albums/${album}`, owner)).status, 423);
    assert.equal((await call('DELETE', `/api/albums/${album}`, owner, undefined, token)).status, 403);
    assert.equal((await call('DELETE', `/api/albums/${album}`, owner, { pin: '0000' }, token)).status, 403);
    assert.equal((await call('DELETE', `/api/albums/${album}`, owner, { pin: '4711' })).status, 204);
    assert.equal((await call('DELETE', `/api/albums/${await newAlbum('Plain', [])}`, owner)).status, 204);
  });

  it('is kept in plain text on the server, and never sent out', async () => {
    await call('PUT', '/api/albums/pin', owner, { pin: '902107', currentPin: '4711' });
    const [kept] = await sql`SELECT pin FROM plain_album_pins WHERE user_id = ${owner.id}`;
    assert.equal(kept?.pin, '902107');
    for (const url of ['/api/albums', '/api/albums/pin', '/api/auth/me']) {
      assert.ok(!(await call('GET', url, owner)).text.includes('902107'), url);
    }
    await call('PUT', '/api/albums/pin', owner, { pin: '4711', currentPin: '902107' });
  });

  it('takes the place of a password from before PINs', async () => {
    const { hashPassword } = await import('../../src/services/auth.js');
    const album = await newAlbum('Old', [await newPhoto()]);
    await sql`UPDATE albums SET password_hash = ${await hashPassword('letters')} WHERE id = ${album}`;
    assert.equal((await call('GET', `/api/albums/${album}`, owner)).json.pinLength, null);
    assert.equal((await call('POST', `/api/albums/${album}/unlock`, owner, { password: 'letters' })).status, 200);
    await call('PUT', '/api/albums/pin', owner, { pin: '4711', accountPassword: PASSWORD });
    assert.equal((await call('POST', `/api/albums/${album}/unlock`, owner, { password: 'letters' })).status, 403);
    assert.equal((await call('POST', `/api/albums/${album}/unlock`, owner, { password: '4711' })).status, 200);
  });
});
