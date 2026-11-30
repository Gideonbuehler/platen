import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { normaliseServerUrl, shareBase } from './url';

describe('normaliseServerUrl', () => {
  it('adds http:// when people type a bare host', () => {
    assert.equal(normaliseServerUrl('tower.local:2283'), 'http://tower.local:2283');
  });

  it('keeps a scheme that was typed, in any case', () => {
    assert.equal(normaliseServerUrl('https://photos.example.com'), 'https://photos.example.com');
    assert.equal(normaliseServerUrl('HTTP://10.0.0.5:2283'), 'HTTP://10.0.0.5:2283');
  });

  it('trims whitespace and trailing slashes', () => {
    assert.equal(normaliseServerUrl('  tower.local:2283//  '), 'http://tower.local:2283');
  });

  it('leaves empty input empty rather than inventing a URL', () => {
    assert.equal(normaliseServerUrl('   '), '');
  });
});

describe('shareBase', () => {
  it('uses the public address when the server has one', () => {
    assert.equal(shareBase('https://photos.example.com/', 'http://192.168.1.20:2283'), 'https://photos.example.com');
  });

  it('falls back to the phone’s own address while the public one is still localhost', () => {
    assert.equal(shareBase('http://localhost:3000', 'http://192.168.1.20:2283'), 'http://192.168.1.20:2283');
    assert.equal(shareBase(undefined, 'http://tower.local:2283/'), 'http://tower.local:2283');
  });
});
