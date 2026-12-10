import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  STORYBOARD_MAX_FRAMES,
  fillMissingFrames,
  planStoryboard,
  storyboardFps,
  storyboardFrameSeconds,
  storyboardLayout,
  storyboardTile,
} from './storyboard.js';

describe('planStoryboard', () => {
  it('gives a long video the most frames, evenly spaced over all of it', () => {
    const plan = planStoryboard(10 * 60_000);
    assert.equal(plan?.frameCount, STORYBOARD_MAX_FRAMES);
    assert.equal(plan?.intervalMs, 6_000);
    assert.equal(plan?.mode, 'seek');
  });

  it('reads a phone clip through once rather than seeking', () => {
    const plan = planStoryboard(45_000);
    assert.equal(plan?.frameCount, 100);
    assert.equal(plan?.intervalMs, 450);
    assert.equal(plan?.mode, 'decode');
  });

  it('keeps frames at least a tenth of a second apart on a short clip', () => {
    const plan = planStoryboard(3_000);
    assert.equal(plan?.frameCount, 30);
    assert.equal(plan?.intervalMs, 100);
  });

  it('covers the whole length exactly, whatever it is', () => {
    for (const duration of [137, 2_345, 6_001, 61_789, 3_600_000]) {
      const plan = planStoryboard(duration);
      assert.ok(plan);
      assert.ok(Math.abs(plan.frameCount * plan.intervalMs - duration) < 1e-6, String(duration));
    }
  });

  it('gives even the shortest clip one frame', () => {
    assert.equal(planStoryboard(40)?.frameCount, 1);
    assert.equal(planStoryboard(40)?.intervalMs, 40);
  });

  it('makes none when the length is unknown', () => {
    assert.equal(planStoryboard(null), null);
    assert.equal(planStoryboard(0), null);
    assert.equal(planStoryboard(Number.NaN), null);
  });
});

describe('storyboard frame times', () => {
  it('takes each frame from the middle of its stretch', () => {
    assert.equal(storyboardFrameSeconds(0, 450), 0.225);
    assert.equal(storyboardFrameSeconds(1, 450), 0.675);
    assert.equal(storyboardFrameSeconds(99, 450), 44.775);
  });

  it('never takes a frame past the end', () => {
    const plan = planStoryboard(61_789)!;
    const last = storyboardFrameSeconds(plan.frameCount - 1, plan.intervalMs);
    assert.ok(last < 61.789);
  });

  it('decodes at one frame per interval', () => {
    assert.equal(storyboardFps(450), 1000 / 450);
    assert.equal(storyboardFps(100), 10);
  });
});

describe('storyboardLayout', () => {
  it('tiles a full storyboard ten by ten', () => {
    assert.deepEqual(storyboardLayout(100, 160, 90, 450), {
      columns: 10,
      rows: 10,
      frameCount: 100,
      frameWidth: 160,
      frameHeight: 90,
      intervalMs: 450,
    });
  });

  it('leaves the last row short when the frames do not fill it', () => {
    const layout = storyboardLayout(37, 90, 160, 100);
    assert.equal(layout.columns, 10);
    assert.equal(layout.rows, 4);
  });

  it('keeps a handful of frames in one row', () => {
    const layout = storyboardLayout(3, 160, 90, 100);
    assert.equal(layout.columns, 3);
    assert.equal(layout.rows, 1);
  });

  it('places each frame row by row from the top left', () => {
    const layout = storyboardLayout(100, 160, 90, 450);
    assert.deepEqual(storyboardTile(0, layout), { left: 0, top: 0 });
    assert.deepEqual(storyboardTile(9, layout), { left: 1440, top: 0 });
    assert.deepEqual(storyboardTile(10, layout), { left: 0, top: 90 });
    assert.deepEqual(storyboardTile(57, layout), { left: 1120, top: 450 });
  });
});

describe('fillMissingFrames', () => {
  it('fills a gap with the frame before it', () => {
    assert.deepEqual(fillMissingFrames(['a', null, 'c', null]), ['a', 'a', 'c', 'c']);
  });

  it('fills a gap at the start with the first frame there is', () => {
    assert.deepEqual(fillMissingFrames([null, null, 'c']), ['c', 'c', 'c']);
  });

  it('is null when no frame was written', () => {
    assert.equal(fillMissingFrames([null, null]), null);
  });
});
