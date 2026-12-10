import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findMotionClip, mp4At, readMotionXmp } from './motion-photo.js';

// Small stand-ins for real files, built here so no binaries are committed.

function box(type: string, ...body: Buffer[]): Buffer {
  const content = Buffer.concat(body);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + content.length, 0);
  header.write(type, 4, 'latin1');
  return Buffer.concat([header, content]);
}

function mvhd(durationMs: number, timescale = 600): Buffer {
  const body = Buffer.alloc(100);
  body.writeUInt32BE(0, 0); // version 0, no flags
  body.writeUInt32BE(timescale, 12);
  body.writeUInt32BE(Math.round((durationMs * timescale) / 1000), 16);
  return box('mvhd', body);
}

/** A tiny MP4: the boxes a player looks for, with filler for the frames. */
function mp4(durationMs = 2500, frames = 300): Buffer {
  const ftyp = box('ftyp', Buffer.from('isom'), Buffer.alloc(4), Buffer.from('isommp42'));
  const moov = box('moov', mvhd(durationMs), box('trak', Buffer.alloc(40)));
  const mdat = box('mdat', Buffer.alloc(frames, 0x5a));
  return Buffer.concat([ftyp, moov, mdat]);
}

/** A JPEG with an optional XMP packet in APP1 and some picture data. */
function jpeg(xmp?: string, picture: Buffer = Buffer.alloc(500, 0x33)): Buffer {
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])];
  if (xmp) {
    const payload = Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'), Buffer.from(xmp, 'utf8')]);
    const header = Buffer.from([0xff, 0xe1, 0, 0]);
    header.writeUInt16BE(payload.length + 2, 2);
    parts.push(header, payload);
  }
  parts.push(Buffer.from([0xff, 0xda]), picture, Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}

const packet = (description: string) =>
  `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
  `<rdf:Description rdf:about="" ${description}</rdf:Description></rdf:RDF></x:xmpmeta>`;

const microVideo = (offset: number) =>
  packet(`GCamera:MicroVideo="1" GCamera:MicroVideoVersion="1" GCamera:MicroVideoOffset="${offset}">`);

const container = (videoLength: number, videoPadding = 0) =>
  packet(
    `GCamera:MotionPhoto="1" GCamera:MotionPhotoVersion="1">` +
      `<Container:Directory><rdf:Seq>` +
      `<rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="image/jpeg" Item:Semantic="Primary" Item:Length="0" Item:Padding="0"/></rdf:li>` +
      `<rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="video/mp4" Item:Semantic="MotionPhoto" Item:Length="${videoLength}" Item:Padding="${videoPadding}"/></rdf:li>` +
      `</rdf:Seq></Container:Directory>`,
  );

/** Samsung's trailer: named blocks, then a directory between SEFH and SEFT. */
function samsungTrailer(): Buffer {
  const directory = Buffer.concat([Buffer.from('SEFH'), Buffer.alloc(24, 0x01)]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(directory.length, 0);
  return Buffer.concat([directory, size, Buffer.from('SEFT')]);
}

function samsungBlock(name: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt16LE(0x0a30, 2);
  header.writeUInt32LE(name.length, 4);
  return Buffer.concat([header, Buffer.from(name, 'latin1'), data]);
}

describe('findMotionClip', () => {
  it('finds nothing in an ordinary photo', () => {
    assert.equal(findMotionClip(jpeg(packet('tiff:Make="Canon">'))), null);
    assert.equal(findMotionClip(jpeg()), null);
  });

  it('follows MicroVideoOffset from the end of the file', () => {
    const video = mp4(3000);
    const file = Buffer.concat([jpeg(microVideo(video.length)), video]);
    const clip = findMotionClip(file);
    assert.deepEqual(clip, {
      offset: file.length - video.length,
      length: video.length,
      durationMs: 3000,
      source: 'micro-video',
    });
    assert.ok(file.subarray(clip!.offset, clip!.offset + clip!.length).equals(video));
  });

  it('reads the clip length from the container directory', () => {
    const video = mp4(1500);
    const file = Buffer.concat([jpeg(container(video.length)), video]);
    const clip = findMotionClip(file);
    assert.equal(clip?.source, 'container');
    assert.equal(clip?.offset, file.length - video.length);
    assert.equal(clip?.length, video.length);
    assert.equal(clip?.durationMs, 1500);
  });

  it('reads directory items written as elements', () => {
    const video = mp4();
    const xmp = packet(
      `GCamera:MotionPhoto="1"><GContainer:Directory><rdf:Seq>` +
        `<rdf:li rdf:parseType="Resource"><GContainerItem:Mime>image/jpeg</GContainerItem:Mime></rdf:li>` +
        `<rdf:li rdf:parseType="Resource"><GContainerItem:Mime>video/mp4</GContainerItem:Mime>` +
        `<GContainerItem:Length>${video.length}</GContainerItem:Length></rdf:li>` +
        `</rdf:Seq></GContainer:Directory>`,
    );
    assert.deepEqual(readMotionXmp(jpeg(xmp)).items[1], {
      mime: 'video/mp4',
      semantic: '',
      length: video.length,
      padding: 0,
    });
    const file = Buffer.concat([jpeg(xmp), video]);
    assert.equal(findMotionClip(file)?.source, 'container');
  });

  it('finds a Samsung clip by its block name and stops before the trailer', () => {
    const video = mp4(2000);
    const file = Buffer.concat([
      jpeg(),
      samsungBlock('Image_UTC_Data', Buffer.from('1700000000000')),
      samsungBlock('MotionPhoto_Data', video),
      samsungTrailer(),
    ]);
    const clip = findMotionClip(file);
    assert.equal(clip?.source, 'samsung');
    assert.equal(clip?.length, video.length);
    assert.ok(file.subarray(clip!.offset, clip!.offset + clip!.length).equals(video));
  });

  it('measures the clip itself when an offset counts a trailer too', () => {
    // Samsung's Google-style XMP counts from the end of the file, trailer
    // included, so the offset is right but the bytes after the clip are not video.
    const video = mp4();
    const trailer = samsungTrailer();
    const file = Buffer.concat([jpeg(microVideo(video.length + trailer.length)), video, trailer]);
    const clip = findMotionClip(file);
    assert.equal(clip?.source, 'micro-video');
    assert.equal(clip?.length, video.length);
  });

  it('walks over a vendor box of its own between the standard ones', () => {
    const ftyp = box('ftyp', Buffer.from('mp42'), Buffer.alloc(4), Buffer.from('isommp42'));
    const video = Buffer.concat([ftyp, box('smrd', Buffer.from('TRUEBLUE')), box('moov', mvhd(800)), box('mdat', Buffer.alloc(90))]);
    const file = Buffer.concat([jpeg(), samsungBlock('MotionPhoto_Data', video), samsungTrailer()]);
    const clip = findMotionClip(file);
    assert.equal(clip?.length, video.length);
    assert.equal(clip?.durationMs, 800);
  });

  it('finds the clip in a HEIC mpvd box', () => {
    const video = mp4(1000);
    const heic = Buffer.concat([
      box('ftyp', Buffer.from('heic'), Buffer.alloc(4), Buffer.from('mif1heic')),
      box('meta', Buffer.alloc(64)),
      box('mdat', Buffer.alloc(400, 0x44)),
      box('mpvd', video),
    ]);
    const clip = findMotionClip(heic);
    assert.equal(clip?.source, 'mpvd');
    assert.equal(clip?.offset, heic.length - video.length);
    assert.equal(clip?.durationMs, 1000);
  });

  it('does not take a HEIC for its own video', () => {
    const heic = Buffer.concat([
      box('ftyp', Buffer.from('heic'), Buffer.alloc(4), Buffer.from('mif1heic')),
      box('meta', Buffer.alloc(64)),
      box('mdat', Buffer.alloc(400, 0x44)),
    ]);
    assert.equal(findMotionClip(heic), null);
  });

  it('finds an appended MP4 with no clue at all', () => {
    const video = mp4();
    const file = Buffer.concat([jpeg(), video]);
    const clip = findMotionClip(file);
    assert.equal(clip?.source, 'scan');
    assert.equal(clip?.offset, file.length - video.length);
  });

  it('falls back to searching when the XMP offset is wrong', () => {
    const video = mp4();
    const file = Buffer.concat([jpeg(microVideo(video.length + 37)), video]);
    const clip = findMotionClip(file);
    assert.equal(clip?.source, 'scan');
    assert.equal(clip?.length, video.length);
  });

  it('shows a photo still when its XMP turns the motion off', () => {
    const video = mp4();
    const xmp = packet(`GCamera:MotionPhoto="0" GCamera:MicroVideoOffset="${video.length}">`);
    assert.equal(findMotionClip(Buffer.concat([jpeg(xmp), video])), null);
  });

  it('ignores "ftyp" in picture data that is not a video', () => {
    const picture = Buffer.concat([Buffer.alloc(100, 0x11), Buffer.from('\0\0\0\x18ftypisom', 'latin1'), Buffer.alloc(100, 0x22)]);
    assert.equal(findMotionClip(jpeg(undefined, picture)), null);
  });

  it('ignores an MP4 with no movie header', () => {
    const headless = Buffer.concat([
      box('ftyp', Buffer.from('isom'), Buffer.alloc(4), Buffer.from('isommp42')),
      box('mdat', Buffer.alloc(200)),
    ]);
    assert.equal(findMotionClip(Buffer.concat([jpeg(), headless])), null);
  });
});

describe('mp4At', () => {
  it('reads a 64-bit box size and a version-1 movie header', () => {
    const ftyp = box('ftyp', Buffer.from('mp42'), Buffer.alloc(4), Buffer.from('isommp42'));
    const header = Buffer.alloc(112);
    header.writeUInt8(1, 0); // version 1
    header.writeUInt32BE(90000, 20); // timescale
    header.writeBigUInt64BE(BigInt(90000 * 4), 24); // 4 s
    const moov = box('moov', box('mvhd', header));
    const frames = Buffer.alloc(64, 0x7f);
    const mdat = Buffer.alloc(16);
    mdat.writeUInt32BE(1, 0);
    mdat.write('mdat', 4, 'latin1');
    mdat.writeBigUInt64BE(BigInt(16 + frames.length), 8);
    const video = Buffer.concat([ftyp, moov, mdat, frames]);
    const file = Buffer.concat([Buffer.alloc(10), video, Buffer.from('trailing bytes')]);
    assert.deepEqual(mp4At(file, 10), { length: video.length, durationMs: 4000 });
  });

  it('refuses the start of the file and places with no ftyp', () => {
    const video = mp4();
    assert.equal(mp4At(video, 0), null);
    assert.equal(mp4At(Buffer.concat([Buffer.alloc(4), video]), 3), null);
  });
});
