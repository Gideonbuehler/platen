import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { VideoStoryboard } from '../types';
import { PX_PER_FRAME } from './frameStep';
import {
  fitFrame,
  frameOfHeight,
  previewLeft,
  spriteOffset,
  spriteSize,
  storyboardFrameAt,
  stripSlots,
} from './storyboard';

/** A 45-second landscape video: 100 frames, 450 ms apart, ten to a row. */
const landscape: VideoStoryboard = { columns: 10, rows: 10, frameCount: 100, frameWidth: 160, frameHeight: 90, intervalMs: 450 };
/** A 3.7-second portrait clip: 37 frames, the last row short. */
const portrait: VideoStoryboard = { columns: 10, rows: 4, frameCount: 37, frameWidth: 90, frameHeight: 160, intervalMs: 100 };

describe('storyboardFrameAt', () => {
  it('shows the frame whose stretch of video holds the time', () => {
    assert.equal(storyboardFrameAt(0, landscape), 0);
    assert.equal(storyboardFrameAt(0.449, landscape), 0);
    assert.equal(storyboardFrameAt(0.45, landscape), 1);
    assert.equal(storyboardFrameAt(22.5, landscape), 50);
    assert.equal(storyboardFrameAt(44.99, landscape), 99);
  });

  it('keeps to the frames there are, at and past either end', () => {
    assert.equal(storyboardFrameAt(45, landscape), 99);
    assert.equal(storyboardFrameAt(600, landscape), 99);
    assert.equal(storyboardFrameAt(-3, landscape), 0);
    assert.equal(storyboardFrameAt(Number.NaN, landscape), 0);
    assert.equal(storyboardFrameAt(3.69, portrait), 36);
  });

  it('lands on a frame boundary despite floating point', () => {
    // 0.3 s / 100 ms is 2.9999999999999996 in floating point.
    assert.equal(storyboardFrameAt(0.3, portrait), 3);
  });
});

describe('sizing a frame', () => {
  it('fits a landscape frame by its width and a portrait one by its height', () => {
    assert.deepEqual(fitFrame(landscape, 144, 144), { width: 144, height: 81, scale: 0.9 });
    assert.deepEqual(fitFrame(portrait, 144, 144), { width: 81, height: 144, scale: 0.9 });
  });

  it('draws a frame to the strip’s height', () => {
    assert.deepEqual(frameOfHeight(landscape, 27), { width: 48, height: 27, scale: 0.3 });
  });

  it('draws the whole image at the same scale, whichever frame shows', () => {
    assert.deepEqual(spriteSize(landscape, 0.5), { width: 800, height: 450 });
    assert.deepEqual(spriteSize(portrait, 1), { width: 900, height: 640 });
  });
});

describe('spriteOffset', () => {
  it('moves the image so the frame sits in the box', () => {
    assert.deepEqual(spriteOffset(0, landscape, 1), { x: 0, y: 0 });
    assert.deepEqual(spriteOffset(9, landscape, 1), { x: -1440, y: 0 });
    assert.deepEqual(spriteOffset(10, landscape, 1), { x: 0, y: -90 });
    assert.deepEqual(spriteOffset(57, landscape, 0.5), { x: -560, y: -225 });
  });

  it('finds a frame in a short last row', () => {
    assert.deepEqual(spriteOffset(36, portrait, 1), { x: -540, y: -480 });
  });

  it('never moves past the frames there are', () => {
    assert.deepEqual(spriteOffset(120, portrait, 1), spriteOffset(36, portrait, 1));
    assert.deepEqual(spriteOffset(-4, portrait, 1), { x: 0, y: 0 });
  });
});

describe('previewLeft', () => {
  it('centres the card over the finger', () => {
    assert.equal(previewLeft(200, 100, 400, 8), 150);
  });

  it('keeps it inside at either end of the bar', () => {
    assert.equal(previewLeft(10, 100, 400, 8), 8);
    assert.equal(previewLeft(395, 100, 400, 8), 292);
  });
});

describe('stripSlots', () => {
  const slot = 48;

  it('puts the frame under the marker in the slot under the middle', () => {
    const slots = stripSlots(22.5, 45, 240, slot, landscape);
    const middle = slots.find((s) => s.left <= 120 && s.left + s.width > 120);
    assert.ok(middle);
    // 22.5 s is film point 5400 (+4 to the frame's middle); its slot starts at 5376.
    assert.equal(middle.key, 112);
    assert.equal(middle.frame, storyboardFrameAt((112.5 * slot) / PX_PER_FRAME / 30, landscape));
  });

  it('covers the strip from edge to edge in the middle of a video', () => {
    const slots = stripSlots(22.5, 45, 240, slot, landscape);
    const first = slots[0]!;
    const last = slots[slots.length - 1]!;
    assert.ok(first.left <= 0 && first.left > -slot);
    assert.ok(last.left + last.width >= 240);
    for (let i = 1; i < slots.length; i++) assert.equal(slots[i]!.left, slots[i - 1]!.left + slot);
  });

  it('moves the slots with the film, a frame’s width per frame', () => {
    const before = stripSlots(10, 45, 240, slot, landscape);
    const after = stripSlots(10 + 1 / 30, 45, 240, slot, landscape);
    const same = after.find((s) => s.key === before[2]!.key)!;
    assert.equal(same.left, before[2]!.left - PX_PER_FRAME);
  });

  it('leaves the strip empty before the start and after the end', () => {
    const start = stripSlots(0, 45, 240, slot, landscape);
    assert.equal(start[0]!.key, 0);
    assert.equal(start[0]!.left, 120 - PX_PER_FRAME / 2);

    const end = stripSlots(44.99, 45, 240, slot, landscape);
    const last = end[end.length - 1]!;
    assert.ok(last.left + last.width <= 120 + PX_PER_FRAME);
    assert.equal(last.frame, 99);
  });

  it('shows nothing until the strip has been measured', () => {
    assert.deepEqual(stripSlots(5, 45, 0, slot, landscape), []);
  });
});
