import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  atEnd,
  formatClock,
  formatFrameTime,
  frameAt,
  frameTime,
  jogFrame,
  PX_PER_FRAME,
  seekTime,
  seekToFrame,
  stepFrame,
  tickKind,
} from './frameStep';

const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

describe('frame stepping', () => {
  it('knows which frame is showing, including at a frame it seeked to', () => {
    assert.equal(frameAt(0), 0);
    assert.equal(frameAt(1), 30);
    assert.equal(frameAt(frameTime(14)), 14);
    assert.equal(frameAt(0.999), 29);
  });

  it('steps one frame on and back, from wherever playback paused', () => {
    near(stepFrame(frameTime(14), 1, 10), frameTime(15));
    near(stepFrame(frameTime(14), -1, 10), frameTime(13));
    near(stepFrame(2.01, 1, 10), frameTime(61), );
  });

  it('stops at the first and last frames', () => {
    near(stepFrame(0, -1, 10), frameTime(0));
    // A one-second video at 30 frames a second ends on frame 29.
    near(stepFrame(frameTime(29), 1, 1), frameTime(29));
    assert.ok(stepFrame(frameTime(29), 1, 1) < 1, 'never past the end');
  });

  it('copes with a duration not known yet', () => {
    near(stepFrame(frameTime(3), 1, 0), frameTime(4));
  });

  it('shows minutes, seconds and the frame within the second', () => {
    assert.equal(formatFrameTime(0), '0:00.00');
    assert.equal(formatFrameTime(frameTime(14)), '0:00.14');
    assert.equal(formatFrameTime(63 + frameTime(5)), '1:03.05');
  });

  it('moves the strip with the finger: dragging left goes forward', () => {
    assert.equal(jogFrame(100, -PX_PER_FRAME * 3, 10), 103);
    assert.equal(jogFrame(100, PX_PER_FRAME * 3, 10), 97);
    // Less than half a frame's width does nothing.
    assert.equal(jogFrame(100, PX_PER_FRAME * 0.4, 10), 100);
    assert.equal(jogFrame(100, -PX_PER_FRAME * 0.4, 10), 100);
  });

  it('keeps a drag within the video', () => {
    assert.equal(jogFrame(2, PX_PER_FRAME * 50, 10), 0);
    // A 1 s video at 30 fps: frames 0 to 29.
    assert.equal(jogFrame(25, -PX_PER_FRAME * 50, 1), 29);
    assert.ok(seekToFrame(29, 1) < 1);
    assert.equal(frameAt(seekToFrame(29, 1)), 29);
  });

  it('marks seconds and every fifth frame on the strip', () => {
    assert.equal(tickKind(0), 'second');
    assert.equal(tickKind(60), 'second');
    assert.equal(tickKind(35), 'fifth');
    assert.equal(tickKind(31), 'frame');
  });

  it('turns a touch on the seek bar into a time', () => {
    assert.equal(seekTime(50, 200, 40), 10);
    assert.equal(seekTime(-20, 200, 40), 0);
    assert.equal(seekTime(260, 200, 40), 40);
    assert.equal(seekTime(50, 0, 40), 0);
    assert.equal(seekTime(50, 200, 0), 0);
  });

  it('knows when a video has played to its end', () => {
    assert.equal(atEnd(9.99, 10), true);
    assert.equal(atEnd(9.5, 10), false);
    assert.equal(atEnd(0, 0), false);
  });

  it('shows a length to the second, with hours when there are any', () => {
    assert.equal(formatClock(0), '0:00');
    assert.equal(formatClock(45.7), '0:45');
    assert.equal(formatClock(723), '12:03');
    assert.equal(formatClock(3723), '1:02:03');
  });
});
