import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import type { UploadActivityReport } from '../types';
import { describeUpload, startUploadReport } from './uploadStatus';

it('says how a run is going, and that it ended', () => {
  const sent: UploadActivityReport[] = [];
  const run = startUploadReport(async (report) => sent.push(report), { deviceName: 'iPhone', total: 5, album: null });
  run.update(0, 0, 'a.heic');
  run.update(2, 1, 'd.heic');
  run.finish();
  assert.deepEqual(sent.map(({ state, done, total }) => [state, done, total]), [['uploading', 0, 5], ['done', 2, 3]]);
  assert.equal(sent[0]!.current?.name, 'a.heic');
});

it('keeps quiet about a run that sent nothing, and survives a failing server', () => {
  let calls = 0;
  const send = async () => { calls++; throw new Error('offline'); };
  startUploadReport(send, { deviceName: 'x', total: 0, album: null }).finish();
  assert.equal(calls, 0);
  const run = startUploadReport(send, { deviceName: 'x', total: 1, album: null });
  run.update(1, 0, null);
  run.finish();
});

it('describes the others', () => {
  const base = { deviceId: 'd', deviceName: 'PC', kind: 'desktop', startedAt: '', updatedAt: '', secondsAgo: 0, total: 10, done: 4, failed: 1, album: 'Trip', current: { name: 'x', progress: 0.5 } } as const;
  assert.deepEqual(describeUpload({ ...base, state: 'uploading' }), { detail: '4 of 10 into Trip, 1 failed', fraction: 0.55 });
  assert.equal(describeUpload({ ...base, state: 'stopped' }).fraction, null);
});
