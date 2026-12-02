import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { Asset } from '../types';
import { phoneFolderName, toSave } from './sharedSavePlan';

const asset = (id: string, ownerId: string, takenAt: string, deletedAt: string | null = null) =>
  ({ id, ownerId, takenAt, deletedAt }) as Asset;

describe('toSave', () => {
  it('takes what others added and has not been saved, oldest first', () => {
    const plan = toSave(
      [
        asset('mine', 'me', '2024-01-03T00:00:00Z'),
        asset('new-late', 'sam', '2024-01-02T00:00:00Z'),
        asset('saved', 'sam', '2024-01-01T00:00:00Z'),
        asset('new-early', 'robin', '2023-12-31T00:00:00Z'),
        asset('binned', 'sam', '2024-01-04T00:00:00Z', '2024-02-01T00:00:00Z'),
      ],
      'me',
      ['saved'],
    );
    assert.deepEqual(
      plan.map((item) => item.id),
      ['new-early', 'new-late'],
    );
  });
});

describe('phoneFolderName', () => {
  it('keeps a name a folder can have', () => {
    assert.equal(phoneFolderName('Lake weekend'), 'Lake weekend');
    assert.equal(phoneFolderName('Trip 2024/25: "best"'), 'Trip 2024 25 best');
    assert.equal(phoneFolderName('  //  '), 'Platen shared');
  });
});
