import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { ServerSetting } from '../types';
import { describeValue, fromDisplay, toDisplay } from './settingValues';

const GIB = 1024 ** 3;

const number = (overrides: Partial<ServerSetting> = {}): ServerSetting => ({
  key: 'MAX_UPLOAD_BYTES',
  label: 'Largest upload',
  description: '',
  group: 'General',
  type: 'number',
  value: 8 * GIB,
  containerValue: 8 * GIB,
  overridden: false,
  restartRequired: false,
  pendingRestart: false,
  min: 0,
  integer: true,
  scale: GIB,
  unit: 'GiB',
  ...overrides,
});

describe('setting values', () => {
  it('shows scaled numbers in their display unit', () => {
    assert.equal(toDisplay(number(), 8 * GIB), '8');
    assert.equal(toDisplay(number(), 1.5 * GIB), '1.5');
    assert.equal(describeValue(number(), 8 * GIB), '8 GiB');
  });

  it('scales back and rounds integers on save', () => {
    assert.deepEqual(fromDisplay(number(), '2'), { value: 2 * GIB });
    assert.deepEqual(fromDisplay(number(), '0,5'), { value: GIB / 2 });
    const third = fromDisplay(number(), '0.333');
    assert.ok('value' in third && Number.isInteger(third.value));
  });

  it('enforces the bounds the server sent', () => {
    const jobs = number({ scale: undefined, unit: undefined, min: 1, max: 32 });
    assert.ok('error' in fromDisplay(jobs, '0'));
    assert.ok('error' in fromDisplay(jobs, '33'));
    assert.ok('error' in fromDisplay(jobs, 'lots'));
    assert.ok('error' in fromDisplay(jobs, ''));
    assert.deepEqual(fromDisplay(jobs, '4'), { value: 4 });
  });

  it('passes booleans and trims strings', () => {
    assert.deepEqual(fromDisplay(number({ type: 'boolean' }), true), { value: true });
    assert.deepEqual(fromDisplay(number({ type: 'string' }), '  redis://x  '), { value: 'redis://x' });
    assert.equal(describeValue(number({ type: 'string' }), ''), 'blank');
  });
});
