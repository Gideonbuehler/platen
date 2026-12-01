import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { DEFAULT_WIDGET_OPTIONS, optionsFor, ROTATE_CHOICES, ROTATION_SIZE, rotationSlotMs } from './options';
import { rotationIndex } from './pick';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

describe('a photo widget’s settings', () => {
  it('default to a caption and a new photo every half hour', () => {
    assert.deepEqual(optionsFor(7, {}), DEFAULT_WIDGET_OPTIONS);
    assert.deepEqual(DEFAULT_WIDGET_OPTIONS, { showCaption: true, rotateEveryMs: 30 * MINUTE });
  });

  it('keep what was chosen for that widget only', () => {
    const stored = { '7': { showCaption: false, rotateEveryMs: 6 * HOUR } };
    assert.deepEqual(optionsFor(7, stored), { showCaption: false, rotateEveryMs: 6 * HOUR });
    assert.deepEqual(optionsFor(8, stored), DEFAULT_WIDGET_OPTIONS);
  });

  it('never rotate faster than Android redraws a widget', () => {
    assert.equal(optionsFor(1, { '1': { rotateEveryMs: 5 * MINUTE } }).rotateEveryMs, 30 * MINUTE);
    assert.ok(ROTATE_CHOICES.every((choice) => choice.ms >= 30 * MINUTE));
  });

  it('keep a rotation long enough for every photo to get its full turn', () => {
    assert.equal(rotationSlotMs(30 * MINUTE), 4 * HOUR, 'short intervals still re-pick every four hours');
    assert.equal(rotationSlotMs(24 * HOUR), ROTATION_SIZE * 24 * HOUR);

    // Daily: within one slot each photo shows for a whole day, in order.
    const slotMs = rotationSlotMs(24 * HOUR);
    const start = 20 * slotMs;
    const shown = Array.from({ length: ROTATION_SIZE }, (_, day) =>
      rotationIndex(ROTATION_SIZE, start + day * 24 * HOUR + 5 * HOUR, 24 * HOUR),
    );
    assert.deepEqual(shown, [0, 1, 2, 3, 4, 5]);
  });
});
