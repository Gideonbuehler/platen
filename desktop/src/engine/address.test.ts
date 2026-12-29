import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { serverAddress } from './address.js';

it('reads the addresses people type', () => {
  assert.equal(serverAddress(' 192.168.1.10:2283 '), 'http://192.168.1.10:2283');
  assert.equal(serverAddress('https://photos.example.com/albums/1'), 'https://photos.example.com');
  assert.equal(serverAddress('tower.local'), 'http://tower.local');
  for (const bad of ['', '  ', 'file:///C:/x', 'javascript://x', 'http://']) assert.equal(serverAddress(bad), null, bad);
});
