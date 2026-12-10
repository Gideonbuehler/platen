import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { autoHideControls } from './videoChrome';

const playing = { playing: true, shown: true, held: false, busy: false };

describe('video controls hiding by themselves', () => {
  it('hide over a playing video', () => {
    assert.equal(autoHideControls(playing), true);
  });

  it('stay while the video is paused, or already hidden', () => {
    assert.equal(autoHideControls({ ...playing, playing: false }), false);
    assert.equal(autoHideControls({ ...playing, shown: false }), false);
  });

  it('stay while a finger is on them, or something is open', () => {
    assert.equal(autoHideControls({ ...playing, held: true }), false);
    assert.equal(autoHideControls({ ...playing, busy: true }), false);
  });
});
