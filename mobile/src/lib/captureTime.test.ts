import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { phoneCaptureTime } from './captureTime';

const NOW = Date.UTC(2026, 11, 1);
const MAY = Date.UTC(2023, 4, 14, 18, 32, 11);
const JUNE = Date.UTC(2023, 5, 1);

describe('phoneCaptureTime', () => {
  it('takes the creation time when the phone has one', () => {
    assert.equal(phoneCaptureTime(MAY, JUNE, NOW), MAY);
  });

  it('falls back to the modification time when the creation time is a 1970 zero', () => {
    assert.equal(phoneCaptureTime(0, JUNE, NOW), JUNE);
    assert.equal(phoneCaptureTime(3_600_000, JUNE, NOW), JUNE);
  });

  it('knows nothing when neither is real', () => {
    assert.equal(phoneCaptureTime(0, 0, NOW), null);
    assert.equal(phoneCaptureTime(undefined, Number.NaN, NOW), null);
    assert.equal(phoneCaptureTime(NOW + 30 * 86_400_000, null, NOW), null);
  });
});
