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
    alreadyStored: async () => new Map(),
    upload: async (file) => {
      sent.push(file.name);
      return { id: `id-${file.name}`, duplicate: false };
    },
    fileInAlbum: async () => {},
    onFiled: () => {},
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
      return new Map(sums.filter((name) => parseInt(name) % 2 === 0).map((name) => [name, `id-${name}`]));
    },
    upload: async (file) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setImmediate(resolve));
      running--;
      sent.push(file.name);
      return { id: 'x', duplicate: false };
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
      return { id: 'x', duplicate: false };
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
      return { id: 'x', duplicate: false };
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
      return { id: 'x', duplicate: false };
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

/** Records what is put in which album, as the server would see it. */
function albumLog(fail: () => unknown = () => null) {
  const calls: { album: string; ids: string[]; batch: string; done: boolean }[] = [];
  return {
    calls,
    fileInAlbum: async (album: string, ids: string[], batch: { id: string; done: boolean }) => {
      await new Promise((resolve) => setImmediate(resolve));
      const error = fail();
      if (error) throw error;
      calls.push({ album, ids: [...ids], batch: batch.id, done: batch.done });
    },
  };
}
const trip = { id: 'trip', name: 'Trip' };

it('files uploads in their album as they land, in one batch closed once', async () => {
  const log = albumLog();
  const t = make({
    fileInAlbum: log.fileInAlbum,
    alreadyStored: async (sums) => new Map(sums.filter((name) => parseInt(name) < 10).map((name) => [name, `id-${name}`])),
  });
  t.queue.add(files(60), trip);
  await t.done();
  const ids = log.calls.flatMap((call) => call.ids);
  // Those already in the library belong in the album too, and none goes twice.
  assert.deepEqual(new Set(ids), new Set(files(60).map((file) => `id-${file.name}`)));
  assert.equal(ids.length, 60);
  assert.ok(log.calls.length > 1, 'filed along the way');
  assert.deepEqual(log.calls.filter((call) => call.done).length, 1);
  assert.equal(log.calls.at(-1)?.done, true);
  assert.equal(new Set(log.calls.map((call) => call.batch)).size, 1);
  assert.match(log.calls[0]!.batch, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(t.summary().album, trip);
});

it('keeps two albums and the library apart', async () => {
  const log = albumLog();
  const t = make({ fileInAlbum: log.fileInAlbum });
  t.queue.add([new File(['x'], 'a.jpg')], trip);
  t.queue.add([new File(['x'], 'b.jpg')], { id: 'home', name: 'Home' });
  t.queue.add([new File(['x'], 'c.jpg')]);
  await t.done();
  assert.deepEqual(log.calls.map((call) => [call.album, call.ids, call.done]).sort(), [
    ['home', ['id-b.jpg'], true],
    ['trip', ['id-a.jpg'], true],
  ]);
  assert.equal(t.summary().album, null);
});

it('says when an album refuses its photos, and can try again', async () => {
  let refused = true;
  const log = albumLog(() => (refused ? fault(403) : null));
  const t = make({ fileInAlbum: log.fileInAlbum });
  t.queue.add(files(3), trip);
  await t.done();
  assert.deepEqual(t.summary().unfiled.map(({ album, count }) => [album.id, count]), [['trip', 3]]);
  refused = false;
  t.queue.retryFailed();
  await t.done();
  assert.equal(log.calls.flatMap((call) => call.ids).length, 3);
  assert.deepEqual([t.summary().unfiled, t.summary().active], [[], false]);
});

it('a file that fails and is retried still reaches its album', async () => {
  let broken = true;
  const log = albumLog();
  const t = make({
    fileInAlbum: log.fileInAlbum,
    upload: async () => {
      if (broken) throw fault(400);
      return { id: 'late', duplicate: false };
    },
  });
  t.queue.add(files(1), trip);
  await t.done();
  broken = false;
  t.queue.retryFailed();
  await t.done();
  assert.deepEqual(log.calls.map((call) => [call.ids, call.done]), [[['late'], true]]);
});

it('waits out a lost connection, however long, without failing anything', async () => {
  let away = 40;
  const t = make({
    upload: async (file) => {
      if (away > 0) throw fault(0, 'network_error');
      return { id: file.name, duplicate: false };
    },
    waitForServer: async () => away-- > 0,
  });
  t.queue.add(files(5));
  await t.done();
  assert.deepEqual([t.summary().uploaded, t.summary().failed.length], [5, 0]);
});

it('keeps going as long as each attempt gets further', async () => {
  let reached = 0;
  const t = make({
    upload: async (_file, onProgress) => {
      reached += 0.05;
      onProgress(reached);
      if (reached < 0.95) throw fault(0, 'network_error');
      return { id: 'x', duplicate: false };
    },
  });
  t.queue.add(files(1));
  await t.done();
  assert.equal(t.summary().uploaded, 1);
});
