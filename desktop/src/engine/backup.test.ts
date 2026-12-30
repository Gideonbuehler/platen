import { strict as assert } from 'node:assert';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import { Backup } from './backup.js';
import { Client, type Session } from './client.js';
import { Ledger } from './ledger.js';

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Just enough of the server to back up to. */
class Fake {
  library = new Map<string, Buffer>();
  partials = new Map<string, { checksum: string; bytes: Buffer }>();
  reports: { state: string; done: number; total: number }[] = [];
  calls: string[] = [];
  valid = 'a1';
  /** Answers this instead, while it returns one. */
  intercept: (call: string) => number | 'cut' | null = () => null;
  server!: Server;
  url = '';

  async listen(port = 0): Promise<void> {
    this.server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('error', () => {});
      request.on('end', () => {
        const call = `${request.method} ${request.url}`;
        this.calls.push(call);
        const answer = (status: number, body: unknown = {}) =>
          response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
        const instead = this.intercept(call);
        if (instead === 'cut') return void request.socket.destroy();
        if (instead) return void answer(instead, { message: `error ${instead}` });

        const raw = Buffer.concat(chunks);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = () => JSON.parse(raw.toString()) as Record<string, any>;
        if (call === 'GET /api/server/info') return void answer(200);
        if (call === 'POST /api/auth/refresh') {
          if (json().refreshToken !== `r${this.valid}`) return void answer(401);
          this.valid = `a${Number(this.valid.slice(1)) + 1}`;
          return void answer(200, { accessToken: this.valid, refreshToken: `r${this.valid}`, expiresIn: 3600 });
        }
        if (request.headers.authorization !== `Bearer ${this.valid}`) return void answer(401);
        if (request.url!.startsWith('/api/uploads/')) {
          this.reports.push(json() as never);
          return void answer(200, []);
        }
        if (call === 'POST /api/assets/check') {
          const wanted = json().checksums as string[];
          return void answer(200, { existing: Object.fromEntries(wanted.filter((c) => this.library.has(c)).map((c) => [c, 'id'])) });
        }
        if (call === 'POST /api/assets/upload') {
          const from = raw.indexOf('\r\n\r\n', raw.indexOf('name="file"')) + 4;
          const bytes = raw.subarray(from, raw.lastIndexOf('\r\n--'));
          this.library.set(sha(bytes), Buffer.from(bytes));
          return void answer(201, { duplicate: false });
        }
        if (call === 'POST /api/assets/uploads') {
          const checksum = json().checksum as string;
          if (!this.partials.has(checksum)) this.partials.set(checksum, { checksum, bytes: Buffer.alloc(0) });
          return void answer(200, { id: checksum, received: this.partials.get(checksum)!.bytes.length });
        }
        const [, id, rest] = /\/api\/assets\/uploads\/(\w+)(.*)/.exec(request.url!)!;
        const partial = this.partials.get(id!)!;
        if (rest === '/complete') {
          assert.equal(sha(partial.bytes), id);
          this.library.set(id!, partial.bytes);
          return void answer(201, { duplicate: false });
        }
        if (rest !== `?offset=${partial.bytes.length}`) return void answer(409);
        partial.bytes = Buffer.concat([partial.bytes, raw]);
        answer(200, { received: partial.bytes.length });
      });
    });
    await new Promise<void>((resolve) => this.server.listen(port, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }
}

let root: string;
let fake: Fake;
let backup: Backup;
let sessions: (Session | null)[];

const put = async (name: string, bytes: Buffer = randomBytes(50)) => {
  const path = join(root, 'photos', name);
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, bytes);
  await utimes(path, 1_600_000_000, 1_600_000_000);
  return bytes;
};
const make = async () => {
  const ledger = new Ledger(join(root, 'ledger.json'));
  await ledger.load();
  backup = new Backup({
    ledger,
    deviceId: 'desktop-1',
    deviceName: 'PC',
    onStatus: () => {},
    timing: { settle: 200, retry: 20, report: 20 },
  });
  return backup;
};
const start = async (expiresAt = Date.now() + 3_600_000) => {
  sessions = [];
  const client = new Client(fake.url, { accessToken: fake.valid, refreshToken: `r${fake.valid}`, expiresAt }, (session) => {
    sessions.push(session);
  });
  await backup.configure({ folders: [join(root, 'photos')], client, paused: false });
  await backup.settled();
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'platen-desktop-'));
  fake = new Fake();
  await fake.listen();
  await make();
});
afterEach(async () => {
  await backup.configure({ folders: [], client: null, paused: false });
  await fake.close();
  await rm(root, { recursive: true, force: true });
});

it('sends photos and videos from every subfolder, and nothing else', async () => {
  const wanted = [await put('a.jpg'), await put('2024/Trip/b.HEIC'), await put('big.mp4', randomBytes(9_000_000))];
  for (const other of ['notes.txt', '.hidden.jpg', '.cache/c.jpg', '$RECYCLE.BIN/d.jpg']) await put(other);
  await put('empty.jpg', Buffer.alloc(0));
  await start();
  assert.deepEqual([...fake.library.keys()].sort(), wanted.map(sha).sort());
  assert.deepEqual([backup.status.state, backup.status.done, backup.status.failed], ['idle', 3, []]);
  while (!fake.reports.some(({ state }) => state === 'done')) await new Promise((resolve) => setTimeout(resolve, 10));
  const last = fake.reports.find(({ state }) => state === 'done')!;
  assert.deepEqual([last.state, last.done, last.total], ['done', 3, 3]);
});

it('does not read or send again what it has dealt with, after a restart too', async () => {
  await put('a.jpg');
  await start();
  fake.library.clear();
  await backup.configure({ folders: [], client: null, paused: false });
  fake.calls = [];
  await make();
  await start();
  assert.deepEqual(fake.calls, []);
});

it('leaves be what the server already has, trashed photos included', async () => {
  const bytes = await put('a.jpg');
  fake.library.set(sha(bytes), bytes);
  await start();
  assert.ok(!fake.calls.includes('POST /api/assets/upload'));
  assert.equal(backup.status.done, 1);
});

it('waits for a file that is still being written', async () => {
  const path = join(root, 'photos', 'new.jpg');
  await put('new.jpg');
  await utimes(path, new Date(), new Date());
  await start();
  assert.equal(fake.library.size, 0);
  await new Promise((resolve) => setTimeout(resolve, 400));
  await backup.settled();
  assert.equal(fake.library.size, 1);
});

it('carries on with a large file from where the connection was cut', async () => {
  const bytes = await put('big.mov', randomBytes(13_000_000));
  let pieces = 0;
  let away = 0;
  fake.intercept = (call) => {
    if (call.startsWith('PUT /api/assets') && ++pieces === 3) away = 4;
    return away > 0 && (away--, true) ? 'cut' : null;
  };
  await start();
  assert.ok(fake.library.get(sha(bytes))?.equals(bytes));
  assert.equal(pieces, 5);
  assert.deepEqual(backup.status.failed, []);
});

it('renews its session once for calls that need it together, and keeps the new one', async () => {
  for (let i = 0; i < 6; i++) await put(`${i}.jpg`);
  await start(0);
  assert.equal(fake.library.size, 6);
  assert.deepEqual(sessions.map((session) => session?.refreshToken), ['ra2']);
});

it('stops when signed out or out of space, and says so', async () => {
  for (let i = 0; i < 5; i++) await put(`${i}.jpg`);
  fake.intercept = (call) => (call === 'POST /api/assets/upload' ? 507 : null);
  await start();
  assert.deepEqual([backup.status.state, backup.status.problem], ['stuck', 'error 507']);
  assert.ok(fake.calls.filter((call) => call === 'POST /api/assets/upload').length <= 2);

  fake.intercept = () => null;
  fake.valid = 'a9';
  await backup.configure({
    folders: [join(root, 'photos')],
    client: new Client(fake.url, { accessToken: 'old', refreshToken: 'old', expiresAt: 0 }, (session) => { sessions.push(session); }),
    paused: false,
  });
  await backup.settled();
  assert.equal(sessions.at(-1), null);
});

it('reports a refused file and still sends the rest', async () => {
  await put('a.jpg');
  await put('b.jpg');
  let first = true;
  fake.intercept = (call) => (call === 'POST /api/assets/upload' && first ? ((first = false), 400) : null);
  await start();
  assert.equal(fake.library.size, 1);
  assert.equal(backup.status.failed.length, 1);
});

it('says which folder it could not read', async () => {
  await start();
  assert.deepEqual(backup.status.unreadable, [join(root, 'photos')]);
});
