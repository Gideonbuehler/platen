import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { timeAgo } from './timeAgo';

describe('timeAgo', () => {
  const now = new Date(2026, 11, 2, 15, 0, 0).getTime();
  const at = (ms: number) => new Date(now - ms).toISOString();

  it('counts minutes and hours today', () => {
    assert.equal(timeAgo(at(20_000), now), 'now');
    assert.equal(timeAgo(at(5 * 60_000), now), '5m');
    assert.equal(timeAgo(at(3 * 3_600_000), now), '3h');
  });

  it('says yesterday, then the day, then the date', () => {
    assert.equal(timeAgo(new Date(2026, 11, 1, 20, 0).toISOString(), now), 'Yesterday');
    assert.notEqual(timeAgo(new Date(2026, 10, 28, 12, 0).toISOString(), now), 'Yesterday');
    assert.match(timeAgo(new Date(2025, 2, 12, 12, 0).toISOString(), now), /2025/);
  });

  it('gives nothing for a time it cannot read', () => {
    assert.equal(timeAgo('soon', now), '');
  });
});
