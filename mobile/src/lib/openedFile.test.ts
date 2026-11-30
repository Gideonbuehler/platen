import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { routeForOpenedFile } from './openedFile';

describe('a photo another app opens', () => {
  it('opens a media library photo in the viewer, among the phone’s photos', () => {
    const uri = 'content://media/external/images/media/1234';
    assert.equal(routeForOpenedFile(uri), `/photo/local-1234?from=${encodeURIComponent(uri)}`);
  });

  it('knows videos and named storage volumes', () => {
    assert.match(routeForOpenedFile('content://media/external_primary/video/media/77'), /^\/photo\/local-77\?/);
  });

  it('opens anything else on its own', () => {
    const uri = 'content://com.whatsapp.provider.media/item/5';
    assert.equal(routeForOpenedFile(uri), `/open?uri=${encodeURIComponent(uri)}`);
    assert.match(routeForOpenedFile('file:///sdcard/Download/a.jpg'), /^\/open\?uri=/);
  });
});
