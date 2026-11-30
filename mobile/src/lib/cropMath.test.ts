import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  dragCrop,
  fitRatio,
  flipHorizontal,
  fractionRatio,
  FULL,
  isEdited,
  orientedSize,
  pixelCrop,
  rotateClockwise,
  UPRIGHT,
  type Rect,
} from './cropMath';

const close = (actual: Rect, expected: Rect) => {
  for (const key of ['x', 'y', 'w', 'h'] as const) {
    assert.ok(Math.abs(actual[key] - expected[key]) < 1e-9, `${key}: ${actual[key]} ≠ ${expected[key]}`);
  }
};

describe('turning and flipping', () => {
  it('takes the crop round with a quarter turn', () => {
    // The top-left quarter ends up top-right.
    const { orientation, rect } = rotateClockwise(UPRIGHT, { x: 0, y: 0, w: 0.5, h: 0.5 });
    assert.equal(orientation.rotation, 90);
    close(rect, { x: 0.5, y: 0, w: 0.5, h: 0.5 });
  });

  it('is back where it started after four turns', () => {
    let state = { orientation: UPRIGHT, rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } };
    for (let i = 0; i < 4; i++) state = rotateClockwise(state.orientation, state.rect);
    assert.deepEqual(state.orientation, UPRIGHT);
    close(state.rect, { x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
  });

  it('flips a turned photo by flipping the original and turning it back the other way', () => {
    const turned = rotateClockwise(UPRIGHT, FULL).orientation;
    const { orientation, rect } = flipHorizontal(turned, { x: 0, y: 0, w: 0.25, h: 1 });
    assert.deepEqual(orientation, { rotation: 270, flipped: true });
    close(rect, { x: 0.75, y: 0, w: 0.25, h: 1 });
  });

  it('swaps width and height for a quarter turn', () => {
    assert.deepEqual(orientedSize(4000, 3000, 90), { width: 3000, height: 4000 });
    assert.deepEqual(orientedSize(4000, 3000, 180), { width: 4000, height: 3000 });
  });
});

describe('cropping', () => {
  it('turns a pixel ratio into the crop’s fractions', () => {
    // A square on a 4:3 photo is three quarters of its width.
    assert.equal(fractionRatio(1, 4000, 3000), 0.75);
  });

  it('fits the biggest box of a ratio, centred on the crop', () => {
    close(fitRatio(FULL, 0.75), { x: 0.125, y: 0, w: 0.75, h: 1 });
    close(fitRatio({ x: 0.8, y: 0, w: 0.2, h: 1 }, 0.75), { x: 0.25, y: 0, w: 0.75, h: 1 });
  });

  it('moves the box without letting it leave the photo', () => {
    close(dragCrop({ x: 0.5, y: 0.5, w: 0.4, h: 0.4 }, 'move', 0.5, -0.1, null, 0.05), {
      x: 0.6,
      y: 0.4,
      w: 0.4,
      h: 0.4,
    });
  });

  it('resizes from a side, never smaller than the minimum', () => {
    close(dragCrop(FULL, 'l', 0.3, 0, null, 0.1), { x: 0.3, y: 0, w: 0.7, h: 1 });
    close(dragCrop(FULL, 'b', 0, -2, null, 0.1), { x: 0, y: 0, w: 1, h: 0.1 });
  });

  it('keeps a set ratio from a corner, holding the opposite corner still', () => {
    const rect = dragCrop({ x: 0, y: 0, w: 0.5, h: 0.5 }, 'br', 0.2, 0, 1, 0.05);
    close(rect, { x: 0, y: 0, w: 0.7, h: 0.7 });
    const shrunk = dragCrop({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, 'tl', 0.1, 0.1, 1, 0.05);
    close(shrunk, { x: 0.6, y: 0.6, w: 0.4, h: 0.4 });
  });

  it('stops a set-ratio corner at the photo’s edge', () => {
    const rect = dragCrop({ x: 0.5, y: 0.6, w: 0.2, h: 0.2 }, 'br', 1, 1, 1, 0.05);
    close(rect, { x: 0.5, y: 0.6, w: 0.4, h: 0.4 });
  });

  it('cuts whole pixels inside the photo', () => {
    assert.deepEqual(pixelCrop({ x: 0.25, y: 0.5, w: 0.5, h: 0.5 }, 4000, 3000), {
      originX: 1000,
      originY: 1500,
      width: 2000,
      height: 1500,
    });
    assert.deepEqual(pixelCrop({ x: 0.9999, y: 0, w: 0.5, h: 1 }, 100, 100).width, 1);
  });

  it('knows an untouched photo from an edited one', () => {
    assert.equal(isEdited(UPRIGHT, FULL), false);
    assert.equal(isEdited(UPRIGHT, { x: 0, y: 0, w: 0.9, h: 1 }), true);
    assert.equal(isEdited({ rotation: 0, flipped: true }, FULL), true);
  });
});
