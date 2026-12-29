import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import type { UploadResult } from '@platen/shared';
import { sendInPieces } from './transfer';

const fault = (status: number, code = 'x') => Object.assign(new Error(code), { status, code });
const RESULT = { asset: { id: 'a' }, duplicate: false } as UploadResult;
const sleep = async () => {};

/** A server that keeps what it is given, and fails when told to. */
function server(faults: (Error | null)[] = []) {
  let kept = '';
  const offsets: number[] = [];
  return {
    kept: () => kept,
    offsets,
    steps: {
      sleep,
      begin: async () => ({ id: 'p', received: kept.length, chunkSize: 4 }),
      put: async (_id: string, offset: number, piece: Blob) => {
        offsets.push(offset);
        const text = await piece.text();
        const failure = faults.shift();
        if (failure) {
          kept += text.slice(0, 2);
          throw failure;
        }
        assert.equal(offset, kept.length);
        kept += text;
        return kept.length;
      },
      complete: async () => RESULT,
    },
  };
}

it('sends the pieces in order and reports how far it is', async () => {
  const s = server();
  const seen: number[] = [];
  assert.equal(await sendInPieces(new Blob(['abcdefghij']), s.steps, (f) => seen.push(f)), RESULT);
  assert.equal(s.kept(), 'abcdefghij');
  assert.deepEqual(s.offsets, [0, 4, 8]);
  assert.equal(seen[0], 0);
});

it('goes on from half a piece when called again after losing the connection', async () => {
  const s = server([null, fault(0, 'network_error')]);
  const file = new Blob(['abcdefghij']);
  await assert.rejects(sendInPieces(file, s.steps), /network_error/);
  await sendInPieces(file, s.steps);
  assert.equal(s.kept(), 'abcdefghij');
  assert.deepEqual(s.offsets, [0, 4, 6]);
});

it('asks again when the server is somewhere else, but not for ever', async () => {
  const s = server([fault(409)]);
  await sendInPieces(new Blob(['abcdefgh']), s.steps);
  assert.equal(s.kept(), 'abcdefgh');

  let asked = 0;
  const stuck = { ...server().steps, put: async () => { asked++; throw fault(409); } };
  await assert.rejects(sendInPieces(new Blob(['abc']), stuck));
  assert.equal(asked, 6);
});

it('takes the answer when the library already has the file', async () => {
  const steps = { ...server().steps, begin: async () => ({ result: RESULT }) };
  assert.equal(await sendInPieces(new Blob(['abc']), steps), RESULT);
});
