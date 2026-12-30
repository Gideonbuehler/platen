import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { deviceName } from './deviceName';

it('names the browser and the device', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
  assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1'), 'Safari on iPhone');
  assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36 Edg/130.0'), 'Edge on Windows');
  assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36'), 'Chrome on Windows');
  assert.equal(deviceName(mac), 'Safari on Mac');
  assert.equal(deviceName(mac, 5), 'Safari on iPad');
});
