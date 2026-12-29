import { createRequire } from 'node:module';
import { crc32, deflateSync } from 'node:zlib';
import { Worker } from 'node:worker_threads';
import sharp from 'sharp';

/**
 * Decoding HEIC, the format iPhones take photos in.
 *
 * sharp's prebuilt libvips reads AVIF but not HEIC: the same container, with
 * HEVC inside, which it leaves out over patents. libheif built to WebAssembly
 * fills the gap without anything to install, on every platform Platen runs on.
 */

const require = createRequire(import.meta.url);

/**
 * Runs on a thread of its own: a 48 MP photo takes seconds, and the server
 * shares its main thread with every request. Plain source text rather than a
 * file, so it is the same under tsx and in the compiled build.
 */
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const libheif = require(workerData.library);
const images = new libheif.HeifDecoder().decode(workerData.bytes);
if (!images || images.length === 0) throw new Error('No picture found in this HEIC file.');
const image = images.find((one) => one.is_primary && one.is_primary()) || images[0];
const width = image.get_width();
const height = image.get_height();
image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (shown) => {
  if (!shown) throw new Error('This HEIC file could not be decoded.');
  parentPort.postMessage({ width, height, data: shown.data }, [shown.data.buffer]);
});
`;

const TIMEOUT_MS = 120_000;

interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

function decodePixels(bytes: Uint8Array): Promise<Pixels> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: { bytes, library: require.resolve('libheif-js/wasm-bundle') },
      execArgv: [],
    });
    const timer = setTimeout(() => finish(new Error('Decoding this HEIC file took too long.')), TIMEOUT_MS);
    const finish = (outcome: Pixels | Error): void => {
      clearTimeout(timer);
      void worker.terminate();
      if (outcome instanceof Error) reject(outcome);
      else resolve(outcome);
    };
    worker.once('message', finish);
    worker.once('error', finish);
    worker.once('exit', () => finish(new Error('The HEIC decoder stopped unexpectedly.')));
  });
}

/** An AVIF has the same container; sharp reads those itself, and faster. */
export function isHeic(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 64)).toString('latin1');
  if (text.slice(4, 8) !== 'ftyp') return false;
  const size = Buffer.from(bytes.buffer, bytes.byteOffset, 4).readUInt32BE(0);
  return /hei[cxms]|hev[cxms]/.test(text.slice(8, Math.min(size, 64)));
}

/**
 * The colour profile a HEIC carries in its `colr` box, or null. iPhones shoot
 * in Display P3; read as plain sRGB, every photo comes out washed out.
 */
export function heicColorProfile(bytes: Uint8Array): Buffer | null {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Item properties live in the `meta` box at the front, before the picture.
  const limit = Math.min(buf.length, 1024 * 1024);
  for (let at = buf.indexOf('colr', 4, 'latin1'); at >= 4 && at < limit; at = buf.indexOf('colr', at + 4, 'latin1')) {
    const size = buf.readUInt32BE(at - 4);
    const kind = buf.toString('latin1', at + 4, at + 8);
    const profile = buf.subarray(at + 8, at - 4 + size);
    // An ICC profile says 'acsp' at byte 36, which rules out a chance match.
    if ((kind === 'prof' || kind === 'rICC') && profile.toString('latin1', 36, 40) === 'acsp') return profile;
  }
  return null;
}

/** Tags a PNG with a colour profile; sharp can convert to one but not assign it. */
function withProfile(png: Buffer, profile: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from('iCCPicc\0\0', 'latin1'), deflateSync(profile)]);
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(body.length - 4, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), body.length + 4);
  const afterHeader = 33; // the signature and IHDR, always first and this long
  return Buffer.concat([png.subarray(0, afterHeader), chunk, png.subarray(afterHeader)]);
}

/** A HEIC as an upright PNG, full size and with its colour profile. */
export async function heicToPng(bytes: Uint8Array): Promise<Buffer> {
  const { width, height, data } = await decodePixels(bytes);
  const png = await sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
    raw: { width, height, channels: 4 },
    limitInputPixels: 1_000_000_000,
  })
    .removeAlpha()
    // Read once and thrown away, so quick beats small.
    .png({ compressionLevel: 1 })
    .toBuffer();
  const profile = heicColorProfile(bytes);
  return profile ? withProfile(png, profile) : png;
}
