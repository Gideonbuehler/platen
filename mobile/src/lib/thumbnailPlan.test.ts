import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { Asset } from '../types';
import { planWarming } from './thumbnailPlan';

const asset = (id: string, takenAt: string, thumbStatus: Asset['thumbStatus'] = 'ready'): Asset =>
  ({ id, takenAt, thumbStatus }) as Asset;

describe('planWarming', () => {
  it('takes the newest photos first, up to the limit', () => {
    const plan = planWarming(
      [asset('a', '2020-01-01T00:00:00Z'), asset('b', '2024-01-01T00:00:00Z'), asset('c', '2022-01-01T00:00:00Z')],
      2,
    );
    assert.deepEqual(
      plan.map((item) => item.id),
      ['b', 'c'],
    );
  });

  it('skips photos only on the phone, without a thumbnail yet, or listed twice', () => {
    const plan = planWarming([
      asset('local-1', '2024-01-01T00:00:00Z'),
      asset('pending', '2024-01-01T00:00:00Z', 'pending'),
      asset('failed', '2024-01-01T00:00:00Z', 'failed'),
      asset('x', '2023-01-01T00:00:00Z'),
      asset('x', '2023-01-01T00:00:00Z'),
    ]);
    assert.deepEqual(
      plan.map((item) => item.id),
      ['x'],
    );
  });

  it('keeps the list order for photos taken at the same moment', () => {
    const same = '2024-05-05T10:00:00Z';
    const plan = planWarming([asset('first', same), asset('second', same), asset('third', same)]);
    assert.deepEqual(
      plan.map((item) => item.id),
      ['first', 'second', 'third'],
    );
  });
});
