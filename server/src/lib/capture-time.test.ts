import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { dateFromFilename, isPlausibleCaptureTime } from './capture-time.js';

const NOW = Date.UTC(2026, 11, 1);
const iso = (name: string) => dateFromFilename(name, NOW)?.toISOString() ?? null;

describe('isPlausibleCaptureTime', () => {
  it('turns down the zeros clocks fall back to', () => {
    assert.equal(isPlausibleCaptureTime(new Date(0), NOW), false);
    assert.equal(isPlausibleCaptureTime(new Date('1970-01-01T05:00:00Z'), NOW), false);
    assert.equal(isPlausibleCaptureTime(new Date('1904-01-01T00:00:00Z'), NOW), false);
    assert.equal(isPlausibleCaptureTime(new Date(Number.NaN), NOW), false);
    assert.equal(isPlausibleCaptureTime(null, NOW), false);
  });

  it('turns down dates in the future, with a little slack', () => {
    assert.equal(isPlausibleCaptureTime(new Date(NOW + 24 * 3600_000), NOW), true);
    assert.equal(isPlausibleCaptureTime(new Date(NOW + 30 * 24 * 3600_000), NOW), false);
  });

  it('takes old photos that are really old', () => {
    assert.equal(isPlausibleCaptureTime(new Date('1985-07-04T12:00:00Z'), NOW), true);
  });
});

describe('dateFromFilename', () => {
  it('reads the names phones and apps give files', () => {
    assert.equal(iso('IMG_20230514_183211.jpg'), '2023-05-14T18:32:11.000Z');
    assert.equal(iso('PXL_20230514_183211123.jpg'), '2023-05-14T18:32:11.000Z');
    assert.equal(iso('VID_20230514_183211.mp4'), '2023-05-14T18:32:11.000Z');
    assert.equal(iso('Screenshot_20230514-183211_Chrome.png'), '2023-05-14T18:32:11.000Z');
    assert.equal(iso('signal-2023-05-14-183211.jpg'), '2023-05-14T18:32:11.000Z');
    assert.equal(iso('2023-05-14 18.32.11.jpg'), '2023-05-14T18:32:11.000Z');
    assert.equal(iso('20230514_183211.heic'), '2023-05-14T18:32:11.000Z');
  });

  it('takes midday for a date with no time', () => {
    assert.equal(iso('IMG-20230514-WA0007.jpg'), '2023-05-14T12:00:00.000Z');
  });

  it('reads a moment written in milliseconds', () => {
    assert.equal(iso('1684078331123.jpg'), '2023-05-14T15:32:11.123Z');
  });

  it('finds nothing in names without a date', () => {
    assert.equal(iso('IMG_1234.JPG'), null);
    assert.equal(iso('DSC01234.jpg'), null);
    assert.equal(iso('holiday.png'), null);
  });

  it('turns down dates that do not exist or have not happened', () => {
    assert.equal(iso('IMG_20230231_101010.jpg'), null);
    assert.equal(iso('IMG_20231301_101010.jpg'), null);
    assert.equal(iso('IMG_20991231_101010.jpg'), null);
  });

  it('does not read a date out of the middle of a longer number', () => {
    assert.equal(iso('photo_120230514.jpg'), null);
  });
});
