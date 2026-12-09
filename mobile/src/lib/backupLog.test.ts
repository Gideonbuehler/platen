import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  appendRun,
  describeDevice,
  describeRun,
  outcomeOf,
  parseLog,
  type RunLogEntry,
} from './backupLog';

const entry = (overrides: Partial<RunLogEntry> = {}): RunLogEntry => ({
  at: '2026-12-09T10:00:00.000Z',
  trigger: 'background',
  outcome: 'skipped',
  reason: 'not plugged in',
  ...overrides,
});

describe('appendRun', () => {
  it('puts the newest first and keeps no more than the limit', () => {
    let log: RunLogEntry[] = [];
    for (let i = 0; i < 5; i++) log = appendRun(log, entry({ at: `t${i}` }), 3);
    assert.deepEqual(
      log.map((e) => e.at),
      ['t4', 't3', 't2'],
    );
  });
});

describe('parseLog', () => {
  it('reads what appendRun stored', () => {
    const log = [entry(), entry({ trigger: 'manual', outcome: 'uploaded', uploaded: 3 })];
    assert.deepEqual(parseLog(JSON.stringify(log)), log);
  });

  it('treats nothing, junk and odd entries as an empty log', () => {
    assert.deepEqual(parseLog(null), []);
    assert.deepEqual(parseLog('not json'), []);
    assert.deepEqual(parseLog('{"a":1}'), []);
    assert.deepEqual(parseLog(JSON.stringify([{ at: 1 }, entry()])), [entry()]);
  });
});

describe('describeRun', () => {
  it('says why a run was skipped', () => {
    assert.equal(describeRun(entry()), 'Skipped: not plugged in');
    assert.equal(describeRun(entry({ reason: 'backup is off' })), 'Skipped: backup is off');
  });

  it('counts what a run sent and what is left', () => {
    assert.equal(describeRun(entry({ outcome: 'uploaded', uploaded: 12, remaining: 340 })), 'Uploaded 12, 340 to go');
    assert.equal(describeRun(entry({ outcome: 'uploaded', uploaded: 2, failed: 1 })), 'Uploaded 2, 1 failed');
    assert.equal(describeRun(entry({ outcome: 'up-to-date' })), 'Up to date');
  });

  it('says where a run stopped part way', () => {
    assert.equal(
      describeRun(entry({ outcome: 'stopped', uploaded: 4, reason: 'not on Wi-Fi', remaining: 10 })),
      'Stopped after 4: not on Wi-Fi, 10 to go',
    );
  });
});

describe('describeDevice', () => {
  it('names the network, the power and where the plug state came from', () => {
    assert.equal(
      describeDevice({ network: 'wifi', metered: false, plugged: true, pluggedFrom: 'android' }),
      'Wi-Fi, plugged in (Android plug check)',
    );
    assert.equal(
      describeDevice({ network: 'cellular', metered: true, plugged: false, pluggedFrom: 'battery' }),
      'cellular, on battery (battery state)',
    );
    assert.equal(
      describeDevice({ network: 'vpn', metered: false, plugged: true, pluggedFrom: 'battery' }),
      'vpn, unmetered, plugged in (battery state)',
    );
  });
});

describe('outcomeOf', () => {
  it('tells a run that never started from one that stopped part way', () => {
    assert.equal(outcomeOf({ uploaded: 0, skipped: 0, failed: 0, blocked: 'Waiting for Wi-Fi.' }), 'skipped');
    assert.equal(outcomeOf({ uploaded: 3, skipped: 0, failed: 0, blocked: 'Waiting for Wi-Fi.' }), 'stopped');
  });

  it('reads the counts of a finished run', () => {
    assert.equal(outcomeOf({ uploaded: 1, skipped: 0, failed: 2 }), 'uploaded');
    assert.equal(outcomeOf({ uploaded: 0, skipped: 0, failed: 2 }), 'failed');
    assert.equal(outcomeOf({ uploaded: 0, skipped: 5, failed: 0 }), 'up-to-date');
  });
});
