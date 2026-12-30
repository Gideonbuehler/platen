import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { supportIn, type PushEnvironment } from './push';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15';

const env = (over: Partial<PushEnvironment>): PushEnvironment => ({
  secure: true,
  userAgent: MAC,
  touchPoints: 0,
  standalone: false,
  capable: false,
  ...over,
});

describe('supportIn', () => {
  it('is fine wherever the browser can', () => {
    assert.equal(supportIn(env({ capable: true })), 'ok');
    assert.equal(supportIn(env({ capable: true, userAgent: IPHONE, touchPoints: 5, standalone: true })), 'ok');
  });

  it('asks for https before anything else', () => {
    assert.equal(supportIn(env({ secure: false, userAgent: IPHONE, touchPoints: 5 })), 'insecure');
  });

  it('sends iPhones and iPads in a browser tab to the Home Screen', () => {
    assert.equal(supportIn(env({ userAgent: IPHONE, touchPoints: 5 })), 'home-screen');
    assert.equal(supportIn(env({ userAgent: MAC, touchPoints: 5 })), 'home-screen');
  });

  it('tells an old iPhone from a browser without notifications', () => {
    assert.equal(supportIn(env({ userAgent: IPHONE, touchPoints: 5, standalone: true })), 'old-ios');
    assert.equal(supportIn(env({})), 'unsupported');
  });
});
