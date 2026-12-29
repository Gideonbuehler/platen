import { strict as assert } from 'node:assert';
import { createHash, randomBytes } from 'node:crypto';
import { it } from 'node:test';
import { Sha256 } from './sha256';

const expected = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

it('agrees with Node at every length around the block boundaries', () => {
  for (let length = 0; length <= 200; length++) {
    const data = randomBytes(length);
    assert.equal(new Sha256().update(data).hex(), expected(data), `length ${length}`);
  }
});

it('gives the same answer however the data is cut up', () => {
  const data = randomBytes(300_000);
  for (const size of [1, 63, 64, 65, 4096, 100_001]) {
    const hash = new Sha256();
    for (let i = 0; i < data.length; i += size) hash.update(data.subarray(i, i + size));
    assert.equal(hash.hex(), expected(data), `pieces of ${size}`);
  }
});

it('counts past 512 MB, where the bit length needs its high half', () => {
  const chunk = randomBytes(8 * 1024 * 1024);
  const ours = new Sha256();
  const theirs = createHash('sha256');
  for (let i = 0; i < 65; i++) {
    ours.update(chunk);
    theirs.update(chunk);
  }
  assert.equal(ours.hex(), theirs.digest('hex'));
});
