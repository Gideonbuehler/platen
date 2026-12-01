import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { registerFirstUser, setup, uniqueBytes, upload, type Harness } from '../helpers.js';

let h: Harness;
let token: string;

before(async () => {
  h = await setup();
  token = (await registerFirstUser(h.app)).accessToken;
});

after(async () => {
  await h.close();
});

const queued = async (type: string) =>
  (
    await h.sql<{ asset_id: string }[]>`
      SELECT payload->>'assetId' AS asset_id FROM jobs WHERE type = ${type} ORDER BY 1
    `
  ).map((row) => row.asset_id);

describe('catch-up for search and faces', () => {
  it('queues the photos a feature has never seen, once', async () => {
    const ready = (await upload(h.app, token, uniqueBytes())).asset.id;
    const scanned = (await upload(h.app, token, uniqueBytes())).asset.id;
    const video = (await upload(h.app, token, uniqueBytes())).asset.id;
    const trashed = (await upload(h.app, token, uniqueBytes())).asset.id;
    const noPreview = (await upload(h.app, token, uniqueBytes())).asset.id;

    // As the worker would have left them: previews made, one already scanned.
    await h.sql`UPDATE assets SET thumb_status = 'ready' WHERE id <> ${noPreview}`;
    await h.sql`UPDATE assets SET faces_scanned_at = now() WHERE id = ${scanned}`;
    await h.sql`UPDATE assets SET type = 'video' WHERE id = ${video}`;
    await h.sql`UPDATE assets SET deleted_at = now() WHERE id = ${trashed}`;
    await h.sql`DELETE FROM jobs WHERE type IN ('embedding', 'face-detect')`;

    const { config } = await import('../../src/config.js');
    const { backfillEnabledFeatures } = await import('../../src/jobs/backfill.js');
    const was = { ml: config.ENABLE_ML, faces: config.ENABLE_FACES };
    config.ENABLE_ML = true;
    config.ENABLE_FACES = true;
    try {
      const messages: string[] = [];
      await backfillEnabledFeatures((m) => messages.push(m));

      assert.deepEqual(await queued('face-detect'), [ready].sort(), 'wrong photos queued for faces');
      assert.deepEqual(
        await queued('embedding'),
        [ready, scanned, video].sort(),
        'wrong photos queued for search',
      );
      assert.equal(messages.filter((m) => /search index|face scanning/.test(m)).length, 2);
      // Copy detection is not a feature to turn on: every photo with a preview gets a fingerprint.
      assert.deepEqual(await queued('fingerprint'), [ready, scanned, video].sort(), 'wrong photos queued for copies');

      // A restart runs it again; nothing is queued twice.
      const again: string[] = [];
      await backfillEnabledFeatures((m) => again.push(m));
      assert.equal((await queued('face-detect')).length, 1);
      assert.equal((await queued('embedding')).length, 3);
      assert.deepEqual(again, []);
    } finally {
      config.ENABLE_ML = was.ml;
      config.ENABLE_FACES = was.faces;
    }
  });

  it('queues nothing for a feature that is off', async () => {
    await h.sql`DELETE FROM jobs WHERE type IN ('embedding', 'face-detect')`;
    const { backfillEnabledFeatures } = await import('../../src/jobs/backfill.js');
    // The harness starts with ENABLE_ML and ENABLE_FACES off.
    await backfillEnabledFeatures(() => {});
    assert.deepEqual(await queued('face-detect'), []);
    assert.deepEqual(await queued('embedding'), []);
  });
});
