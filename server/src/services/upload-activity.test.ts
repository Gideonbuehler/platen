import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UploadActivityReport } from '@platen/shared';
import { forgetUpload, listUploads, reportUpload, SILENT_AFTER_MS } from './upload-activity.js';

const report = (over: Partial<UploadActivityReport> = {}): UploadActivityReport => ({
  deviceName: 'iPhone',
  kind: 'web',
  state: 'uploading',
  startedAt: '2026-01-01T00:00:00.000Z',
  total: 10,
  done: 3,
  failed: 0,
  album: null,
  current: { name: 'a.jpg', progress: 0.5 },
  ...over,
});

test('shows a device to its own person only, and forgets it on request', () => {
  reportUpload('u1', 'phone', report());
  assert.equal(listUploads('u1')[0]!.done, 3);
  assert.deepEqual(listUploads('u2'), []);
  forgetUpload('u1', 'phone');
  assert.deepEqual(listUploads('u1'), []);
});

test('a device that goes quiet reads as stopped, and is dropped a day later', () => {
  reportUpload('u3', 'phone', report(), 0);
  assert.equal(listUploads('u3', SILENT_AFTER_MS)[0]!.state, 'uploading');
  assert.equal(listUploads('u3', SILENT_AFTER_MS + 1)[0]!.state, 'stopped');
  assert.deepEqual(listUploads('u3', 25 * 3_600_000), []);
});

test('a finished one is kept for an hour, with its age', () => {
  reportUpload('u4', 'pc', report({ state: 'done' }), 0);
  const [kept] = listUploads('u4', 200_000);
  assert.deepEqual([kept!.state, kept!.secondsAgo], ['done', 200]);
  assert.deepEqual(listUploads('u4', 3_601_000), []);
});

test('a late report does not bring back a finished run, but a new run shows', () => {
  reportUpload('u6', 'pc', report({ state: 'done' }));
  reportUpload('u6', 'pc', report());
  assert.equal(listUploads('u6')[0]!.state, 'done');
  reportUpload('u6', 'pc', report({ startedAt: '2026-01-01T01:00:00.000Z' }));
  assert.equal(listUploads('u6')[0]!.state, 'uploading');
});

test('keeps only the devices heard from last', () => {
  for (let i = 0; i < 30; i++) reportUpload('u5', `d${i}`, report());
  const ids = listUploads('u5').map((a) => a.deviceId);
  assert.equal(ids.length, 20);
  assert.ok(ids.includes('d29') && !ids.includes('d0'));
});
