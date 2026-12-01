import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  clampScale,
  clampTranslate,
  dismissProgress,
  dismissScale,
  draggedRect,
  infoProgress,
  MAX_SCALE,
  shouldDismiss,
  shouldOpenInfo,
  zoomAbout,
} from './zoomMath';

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

describe('swiping down to close', () => {
  it('grows from 0 to 1 over the first part of the screen and stays there', () => {
    assert.equal(dismissProgress(0, 800), 0);
    assert.equal(dismissProgress(-50, 800), 0, 'dragging up is not closing');
    assert.equal(dismissProgress(180, 800), 0.5);
    assert.equal(dismissProgress(2000, 800), 1);
  });

  it('shrinks the photo, but not to nothing', () => {
    assert.equal(dismissScale(0), 1);
    assert.ok(Math.abs(dismissScale(1) - 0.6) < 1e-9);
  });

  it('closes on a long enough drag or a downward flick, not on a nudge', () => {
    assert.equal(shouldDismiss(150, 0, 800), true);
    assert.equal(shouldDismiss(60, 0, 800), false);
    assert.equal(shouldDismiss(40, 1500, 800), true, 'a quick flick');
    assert.equal(shouldDismiss(10, 1500, 800), false, 'a flick that barely moved');
    assert.equal(shouldDismiss(150, -2000, 800) && shouldDismiss(60, -2000, 800), false);
  });

  it('reports where the shrunken, moved photo is, for the close to start from', () => {
    // A 400x300 photo centred in a 400x800 frame, at half size, moved 10 right and 100 down.
    const rest = { x: 0, y: 250, width: 400, height: 300 };
    assert.deepEqual(draggedRect(rest, 400, 800, 10, 100, 0.5), { x: 110, y: 425, width: 200, height: 150 });
    // At rest it is where it was.
    assert.deepEqual(draggedRect(rest, 400, 800, 0, 0, 1), rest);
  });
});

describe('swiping up for the info panel', () => {
  it('follows the finger up from closed, and down from open', () => {
    assert.equal(infoProgress(0, -200, 400), 0.5);
    assert.equal(infoProgress(1, 100, 400), 0.75);
    assert.equal(infoProgress(0, 50, 400), 0, 'down from closed stays closed');
    assert.equal(infoProgress(1, -100, 400), 1, 'up from open stays open');
  });

  it('opens on a light flick up or a quarter of the way, closes on a flick down', () => {
    assert.equal(shouldOpenInfo(0.1, -400), true, 'a light flick');
    assert.equal(shouldOpenInfo(0.9, 400), false);
    assert.equal(shouldOpenInfo(0.3, 0), true, 'a short, slow swipe');
    assert.equal(shouldOpenInfo(0.2, 0), false);
  });
});
