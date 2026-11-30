import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { Asset } from '../types';
import { deleteTargets, freeableOnPhone, planDelete, type DeleteTarget } from './deletePlan';
import { localToAsset } from './gallery';

function serverAsset(id: string, local?: Asset['local']): Asset {
  const takenAt = '2024-06-01T12:00:00.000Z';
  return {
    ...localToAsset(
      { id: 'x', uri: '', filename: `${id}.jpg`, type: 'image', width: 1, height: 1, durationMs: null, takenAt },
      false,
    ),
    id,
    ownerId: 'u1',
    local,
  };
}

function phoneOnly(phoneId: string, backedUp: boolean): Asset {
  return localToAsset(
    {
      id: phoneId,
      uri: `file:///dcim/${phoneId}.jpg`,
      filename: `${phoneId}.jpg`,
      type: 'image',
      width: 1,
      height: 1,
      durationMs: null,
      takenAt: '2024-06-01T12:00:00.000Z',
    },
    backedUp,
  );
}

const target = (overrides: Partial<DeleteTarget>): DeleteTarget => ({
  assetId: 'a',
  serverId: 'a',
  phoneId: null,
  backedUp: true,
  type: 'image',
  ...overrides,
});

describe('where a photo’s copies are', () => {
  it('finds the phone copy of a Platen photo the list did not attach one to', () => {
    const [found] = deleteTargets([serverAsset('s1')], { p1: 's1' }, new Set());
    assert.deepEqual(found, { assetId: 's1', serverId: 's1', phoneId: 'p1', backedUp: true, type: 'image' });
  });

  it('finds the Platen copy of a phone photo shown before its server page loaded', () => {
    const [found] = deleteTargets([phoneOnly('p1', true)], { p1: 's1' }, new Set(['p1']));
    assert.equal(found!.serverId, 's1');
    assert.equal(found!.phoneId, 'p1');
  });

  it('counts a photo backup sent as safe even before its server copy is known', () => {
    const [found] = deleteTargets([phoneOnly('p1', false)], {}, new Set(['p1']));
    assert.equal(found!.serverId, null);
    assert.equal(found!.backedUp, true);
  });

  it('marks a photo only on the phone, never sent, as not backed up', () => {
    const [found] = deleteTargets([phoneOnly('p1', false)], {}, new Set());
    assert.equal(found!.backedUp, false);
  });
});

describe('what deleting offers', () => {
  it('only moves to Platen’s trash when nothing is on the phone', () => {
    const plan = planDelete([target({})], true);
    assert.deepEqual(plan.choices.map((c) => c.choice), ['everywhere']);
    assert.equal(plan.title, 'Move this photo to the trash?');
  });

  it('offers removing from the phone alone when Platen has a copy', () => {
    const plan = planDelete([target({ phoneId: 'p1' })], true);
    assert.deepEqual(plan.choices.map((c) => c.choice), ['phone', 'everywhere']);
  });

  it('never offers removing from the phone alone for a photo that is not backed up', () => {
    const plan = planDelete([target({ serverId: null, phoneId: 'p1', backedUp: false })], false);
    assert.deepEqual(plan.choices.map((c) => c.choice), ['everywhere']);
    assert.match(plan.message, /isn’t backed up/);
    assert.match(plan.message, /can’t be undone/);
  });

  it('says what happens to the ones only on the phone in a mixed selection', () => {
    const plan = planDelete(
      [target({ phoneId: 'p1' }), target({ assetId: 'b', serverId: null, phoneId: 'p2', backedUp: false })],
      false,
    );
    assert.equal(plan.title, 'Delete 2 photos?');
    assert.match(plan.message, /only the 1 that Platen has a copy of/);
    assert.match(plan.message, /can’t be recovered/);
  });

  it('names videos and mixed selections for what they are', () => {
    assert.equal(planDelete([target({ type: 'video' })], true).title, 'Move this video to the trash?');
    assert.equal(planDelete([target({}), target({ type: 'video' })], true).title, 'Move 2 items to the trash?');
  });
});

describe('freeing up space', () => {
  it('only offers photos the server says it still has, and adds up their size', () => {
    const found = freeableOnPhone(
      ['p1', 'p2', 'p3'],
      [
        { deviceAssetId: 'p1', fileSize: 100 },
        { deviceAssetId: 'p3', fileSize: 50 },
        { deviceAssetId: 'gone-from-phone', fileSize: 999 },
      ],
    );
    assert.deepEqual(found.ids, ['p1', 'p3']);
    assert.equal(found.bytes, 150);
  });
});
