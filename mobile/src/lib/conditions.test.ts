import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { uploadBlockedReason, type DeviceState } from './conditions';

const device = (overrides: Partial<DeviceState> = {}): DeviceState => ({
  networkType: 'wifi',
  metered: false,
  charging: true,
  ...overrides,
});

describe('uploadBlockedReason', () => {
  it('allows anything when no rule is on', () => {
    const rules = { wifiOnly: false, chargingOnly: false };
    assert.equal(uploadBlockedReason(rules, device({ networkType: 'cellular', charging: false })), null);
  });

  it('waits for power when charging-only is on', () => {
    const rules = { wifiOnly: false, chargingOnly: true };
    assert.match(uploadBlockedReason(rules, device({ charging: false }))!, /plugged in/);
    assert.equal(uploadBlockedReason(rules, device({ charging: true })), null);
  });

  it('waits for Wi-Fi when Wi-Fi only is on', () => {
    const rules = { wifiOnly: true, chargingOnly: false };
    assert.match(uploadBlockedReason(rules, device({ networkType: 'cellular', metered: true }))!, /Wi-Fi/);
    assert.match(uploadBlockedReason(rules, device({ networkType: 'none', metered: null }))!, /network/);
    assert.equal(uploadBlockedReason(rules, device({ networkType: 'ethernet' })), null);
  });

  it('trusts the metered flag behind a VPN', () => {
    const rules = { wifiOnly: true, chargingOnly: false };
    assert.equal(uploadBlockedReason(rules, device({ networkType: 'vpn', metered: false })), null);
    assert.ok(uploadBlockedReason(rules, device({ networkType: 'vpn', metered: true })));
    assert.ok(uploadBlockedReason(rules, device({ networkType: 'vpn', metered: null })));
  });

  it('checks power before network', () => {
    const rules = { wifiOnly: true, chargingOnly: true };
    const reason = uploadBlockedReason(rules, device({ networkType: 'cellular', charging: false }));
    assert.match(reason!, /plugged in/);
  });
});
