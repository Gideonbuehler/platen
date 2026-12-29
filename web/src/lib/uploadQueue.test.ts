import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { RETRY_DELAYS_MS, UploadQueue, type UploadQueueDeps, type UploadSummary } from './uploadQueue';

const files = (count: number) => Array.from({ length: count }, (_, i) => new File(['x'], `${i}.jpg`));
const fault = (status: number, code = 'x') => Object.assign(new Error(`fault ${status}`), { status, code });

function make(overrides: Partial<UploadQueueDeps> = {}) {
  const sent: string[] = [];
  let summary!: UploadSummary;
  let settle!: () => void;
  let settled = new Promise<void>((resolve) => (settle = resolve));
  const queue = new UploadQueue({
    hash: async (file) => file.name,
    alreadyStored: async () => new Set(),
    upload: async (file) => {
      sent.push(file.name);
      return { duplicate: false };
    },
    onChange: (next) => (summary = next),
    onSettled: () => settle(),
    sleep: () => new Promise((resolve) => setImmediate(resolve)),
    ...overrides,
  });
  return {
    queue,
    sent,
    summary: () => summary,
    done: async () => {
      await settled;
      settled = new Promise((resolve) => (settle = resolve));
    },
  };
}

it('sends each file once, two at a time, and skips the ones already stored', async () => {
  const sent: string[] = [];
  let running = 0;
  let most = 0;
  const calls: number[] = [];
  const t = make({
    alreadyStored: async (sums) => {
      calls.push(sums.length);
      return new Set(sums.filter((name) => parseInt(name) % 2 === 0));
    },
    upload: async (file) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setImmediate(resolve));
      running--;
      sent.push(file.name);
      return { duplicate: false };
    },
  });
  t.queue.add(files(1000));
  await t.done();
  assert.equal(sent.length, 500);
  assert.equal(new Set(sent).size, 500);
  assert.equal(most, 2);
  assert.ok(calls.length < 40, `${calls.length} checks`);
  const { uploaded, duplicates, active, failed } = t.summary();
  assert.deepEqual([uploaded, duplicates, active, failed.length], [500, 500, false, 0]);
});

it('uploads anyway when a file cannot be hashed or the check fails', async () => {
  const t = make({
    hash: async (file) => (file.name === '0.jpg' ? null : file.name),
    alreadyStored: async () => Promise.reject(fault(500)),
  });
  t.queue.add(files(3));
  await t.done();
  assert.deepEqual(t.sent.sort(), ['0.jpg', '1.jpg', '2.jpg']);
});

it('keeps trying through a dropped connection or a restarting server', async () => {
  let attempts = 0;
  const t = make({
    upload: async () => {
      attempts++;
      if (attempts === 1) throw fault(0, 'network_error');
      if (attempts === 2) throw fault(502);
      return { duplicate: false };
    },
  });
  t.queue.add(files(1));
  await t.done();
  assert.equal(attempts, 3);
  assert.equal(t.summary().uploaded, 1);
});

it('gives up in the end, keeps the failure, and can try it again', async () => {
  let attempts = 0;
  let broken = true;
  const t = make({
    upload: async () => {
      attempts++;
      if (broken) throw fault(0, 'network_error');
      return { duplicate: false };
    },
  });
  t.queue.add(files(1));
  await t.done();
  assert.equal(attempts, RETRY_DELAYS_MS.length + 1);
  assert.equal(t.summary().failed.length, 1);

  broken = false;
  t.queue.add(files(2)); // a further drop must not lose the failure
  await t.done();
  assert.deepEqual([t.summary().total, t.summary().failed.length], [3, 1]);
  t.queue.retryFailed();
  await t.done();
  assert.deepEqual([t.summary().uploaded, t.summary().failed.length], [3, 0]);
});

it('does not retry a file the server refuses', async () => {
  let attempts = 0;
  const t = make({
    upload: async () => {
      attempts++;
      throw fault(400);
    },
  });
  t.queue.add(files(1));
  await t.done();
  assert.equal(attempts, 1);
});

it('stops sending once the quota is full, and accounts for every file', async () => {
  let attempts = 0;
  const t = make({
    upload: async () => {
      attempts++;
      throw fault(507);
    },
  });
  t.queue.add(files(500));
  await t.done();
  assert.equal(t.summary().failed.length, 500);
  assert.ok(attempts < 20, `${attempts} attempts`);
});

it('sends nothing more after a reset', async () => {
  let release!: () => void;
  let attempts = 0;
  const t = make({
    upload: async (_file, _progress, signal) => {
      attempts++;
      await new Promise<void>((resolve) => (release = resolve));
      assert.ok(signal.aborted);
      return { duplicate: false };
    },
  });
  t.queue.add(files(10));
  while (attempts === 0) await new Promise((resolve) => setImmediate(resolve));
  const before = attempts;
  t.queue.reset();
  release();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(attempts, before);
  assert.equal(t.queue.active, false);
});
