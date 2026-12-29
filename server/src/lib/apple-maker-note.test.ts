import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import exifr from 'exifr';
import { appleContentId, normalizeContentId } from './apple-maker-note.js';

const ID = '5A2C1F0E-7B3D-4E69-8A11-0C9D8E7F6A5B';

/** As an iPhone lays it out: header, one other tag, the identifier, its text. */
function note(id: string): Buffer {
  const text = Buffer.from(`${id}\0`);
  const head = Buffer.from('Apple iOS\0\0\x01MM', 'latin1');
  const directory = Buffer.alloc(2 + 2 * 12 + 4);
  directory.writeUInt16BE(2, 0);
  directory.writeUInt16BE(0x0001, 2);
  directory.writeUInt16BE(9, 4);
  directory.writeUInt32BE(1, 6);
  directory.writeUInt32BE(15, 10);
  directory.writeUInt16BE(0x0011, 14);
  directory.writeUInt16BE(2, 16);
  directory.writeUInt32BE(text.length, 18);
  directory.writeUInt32BE(head.length + directory.length, 22);
  return Buffer.concat([head, directory, text]);
}

it('reads the identifier', () => assert.equal(appleContentId(note(ID)), ID));

it('gives null for other cameras and cut-off notes', () => {
  assert.equal(appleContentId(Buffer.from('Nikon\0\x02\x10\0\0MM\0*\0\0\0\x08', 'latin1')), null);
  for (let length = 0; length < note(ID).length; length++) {
    assert.equal(appleContentId(note(ID).subarray(0, length)), null, `cut at ${length}`);
  }
});

it('compares equal however each half writes it', () => {
  assert.equal(normalizeContentId(` ${ID.toLowerCase()}\0`), ID);
  assert.equal(normalizeContentId('hello'), null);
  assert.equal(normalizeContentId(undefined), null);
});

it('comes through the EXIF reader intact', async () => {
  const maker = note(ID);
  // A TIFF whose first directory points at an Exif one holding only the note.
  const tiff = Buffer.alloc(44);
  tiff.write('MM\0*', 0, 'latin1');
  tiff.writeUInt32BE(8, 4);
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    tiff.writeUInt16BE(1, at);
    tiff.writeUInt16BE(tag, at + 2);
    tiff.writeUInt16BE(type, at + 4);
    tiff.writeUInt32BE(count, at + 6);
    tiff.writeUInt32BE(value, at + 10);
  };
  entry(8, 0x8769, 4, 1, 26);
  entry(26, 0x927c, 7, maker.length, 44);
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, maker]);
  const size = Buffer.alloc(2);
  size.writeUInt16BE(exif.length + 2);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), size, exif, Buffer.from([0xff, 0xd9])]);

  const tags = await exifr.parse(jpeg, { tiff: true, exif: true, gps: true, makerNote: true, translateValues: false });
  assert.ok(tags.makerNote instanceof Uint8Array);
  assert.equal(appleContentId(tags.makerNote), ID);
});
