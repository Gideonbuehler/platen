import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { clampScale, clampTranslate, MAX_SCALE, zoomAbout } from './zoomMath';

describe('zoom maths', () => {
  it('keeps the scale between fit and the maximum', () => {
    assert.equal(clampScale(0.5), 1);
    assert.equal(clampScale(3), 3);
    assert.equal(clampScale(100), MAX_SCALE);
  });

  it('never lets a zoomed image uncover its frame', () => {
    // 400px wide at 2x has 400px extra: 200 each way.
    assert.equal(clampTranslate(500, 2, 400), 200);
    assert.equal(clampTranslate(-500, 2, 400), -200);
    assert.equal(clampTranslate(50, 2, 400), 50);
    assert.equal(clampTranslate(50, 1, 400), 0, 'no panning at fit');
  });

  it('keeps the point under the fingers still', () => {
    // A point 100px right of centre, zooming 1x -> 2x from no offset: the
    // image must move 100px left so that point stays under the finger.
    const translate = zoomAbout(100, 0, 1, 2);
    assert.equal(translate, -100);
    // Where that image point lands on screen: translate + offset * scale.
    assert.equal(translate + 100 * 2, 100);
    // Zooming about the centre needs no movement.
    assert.equal(zoomAbout(0, 0, 1, 3), 0);
  });
});
