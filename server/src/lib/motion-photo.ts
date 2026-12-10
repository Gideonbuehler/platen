/**
 * Motion photos: a still with a few seconds of video stored in the same file.
 *
 * Samsung and Google Pixel cameras (and many others that copied Google's
 * format) write an ordinary JPEG or HEIC and append an MP4 after the picture.
 * Anything that reads only the picture sees a normal photo, which is why these
 * files survive every backup and transfer intact; the clip is simply ignored.
 *
 * Several clues say where the clip starts, and phones disagree on which they
 * write, so this tries each in turn:
 *
 *  1. Google's `Container:Directory` in the XMP, listing every item appended
 *     after the picture with its length (Motion Photo format 1.0).
 *  2. Google's older `MicroVideoOffset`: how far from the end of the file the
 *     clip begins.
 *  3. Samsung's `MotionPhoto_Data` block name, written just before the clip.
 *  4. A top-level `mpvd` box, where Google's HEIC motion photos keep it.
 *  5. Failing all of those, any MP4 `ftyp` box after the start of the file.
 *
 * A clue is only a place to look. Every candidate must parse as an MP4 — an
 * `ftyp` box, then a run of top-level boxes including a `moov` — and the clip's
 * length is taken from those boxes rather than from the clue. That is what
 * keeps a Samsung trailer, a stale offset or a stray "ftyp" inside compressed
 * picture data from producing a broken video.
 *
 * Pure: takes the file's bytes, returns where the clip is. Reading and writing
 * files is the caller's job.
 */

export type MotionSource = 'container' | 'micro-video' | 'samsung' | 'mpvd' | 'scan';

export interface MotionClip {
  /** Where the MP4 starts in the file. */
  offset: number;
  /** The MP4's length in bytes. */
  length: number;
  /** From the MP4's movie header; null when it does not say. */
  durationMs: number | null;
  /** Which clue found it. */
  source: MotionSource;
}

interface Box {
  type: string;
  start: number;
  headerSize: number;
  end: number;
}

/** Reads the box header at `at`, or null when there is no whole box there. */
function readBox(buf: Uint8Array, at: number, limit: number): Box | null {
  if (at < 0 || at + 8 > limit) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let size = view.getUint32(at);
  const type = latin1(buf, at + 4, at + 8);
  let headerSize = 8;
  if (size === 1) {
    if (at + 16 > limit) return null;
    const large = view.getBigUint64(at + 8);
    if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    size = Number(large);
    headerSize = 16;
  } else if (size === 0) {
    size = limit - at; // the last box, running to the end
  }
  if (size < headerSize || at + size > limit) return null;
  return { type, start: at, headerSize, end: at + size };
}

/** A box of the clip itself, as opposed to whatever follows it. */
function readClipBox(buf: Uint8Array, at: number): Box | null {
  // Only media data is written with "to the end of the file" as its size;
  // anything else claiming it would swallow a trailer.
  if (at + 8 <= buf.length && buf[at] === 0 && buf[at + 1] === 0 && buf[at + 2] === 0 && buf[at + 3] === 0) {
    if (latin1(buf, at + 4, at + 8) !== 'mdat') return null;
  }
  const box = readBox(buf, at, buf.length);
  return box && BOX_TYPE.test(box.type) ? box : null;
}

function latin1(buf: Uint8Array, start: number, end: number): string {
  let out = '';
  for (let i = start; i < end; i++) out += String.fromCharCode(buf[i]!);
  return out;
}

/**
 * A box type as MP4 writers spell them: four letters, digits or spaces. Any
 * such box that fits is walked over, vendors' own included (Samsung puts some
 * of its own beside the standard ones); the clip ends at the first bytes that
 * are not one, which is where whatever the phone wrote after it begins.
 */
const BOX_TYPE = /^[A-Za-z0-9 ]{4}$/;

/**
 * The MP4 starting at `offset`, if one does: its length and duration. Null
 * when the bytes there are not a playable MP4.
 */
export function mp4At(buf: Uint8Array, offset: number): { length: number; durationMs: number | null } | null {
  // Offset 0 is the file itself: a HEIC begins with an `ftyp` of its own.
  if (!Number.isInteger(offset) || offset <= 0) return null;

  const first = readBox(buf, offset, buf.length);
  if (!first || first.type !== 'ftyp') return null;
  // A brand, a version and a few compatible brands. Anything far larger is
  // four letters that happened to spell "ftyp".
  const ftypSize = first.end - first.start;
  if (ftypSize < 16 || ftypSize > 1024) return null;

  let at = offset;
  let durationMs: number | null = null;
  let sawMoov = false;
  while (at < buf.length) {
    const box = readClipBox(buf, at);
    if (!box) break;
    if (box.type === 'moov') {
      sawMoov = true;
      durationMs = movieDuration(buf, box);
    }
    at = box.end;
  }
  // Without a movie header nothing can play it.
  if (!sawMoov) return null;
  return { length: at - offset, durationMs };
}

/** The duration in the `mvhd` box inside `moov`. */
function movieDuration(buf: Uint8Array, moov: Box): number | null {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let at = moov.start + moov.headerSize;
  while (at < moov.end) {
    const box = readBox(buf, at, moov.end);
    if (!box) return null;
    if (box.type === 'mvhd') {
      const body = box.start + box.headerSize;
      const version = buf[body];
      if (version === 1) {
        if (body + 32 > box.end) return null;
        const timescale = view.getUint32(body + 20);
        const duration = Number(view.getBigUint64(body + 24));
        return toMs(duration, timescale, Number.MAX_SAFE_INTEGER);
      }
      if (body + 20 > box.end) return null;
      return toMs(view.getUint32(body + 16), view.getUint32(body + 12), 0xffffffff);
    }
    at = box.end;
  }
  return null;
}

function toMs(duration: number, timescale: number, unknown: number): number | null {
  if (!timescale || duration === unknown) return null;
  return Math.round((duration * 1000) / timescale);
}

// ---------------------------------------------------------------------------
// XMP
// ---------------------------------------------------------------------------

interface ContainerItem {
  mime: string;
  semantic: string;
  length: number;
  padding: number;
}

export interface MotionXmp {
  /** `Camera:MotionPhoto` (or the older `MicroVideo`) as written; null when absent. */
  motionPhoto: number | null;
  /** `MicroVideoOffset`: bytes from the end of the file to the clip. */
  microVideoOffset: number | null;
  /** The `Container:Directory` items, in file order. Empty when absent. */
  items: ContainerItem[];
}

const XMP_OPEN = 'x:xmpmeta';
const XMP_CLOSE = '</x:xmpmeta>';

/**
 * Every XMP packet in the file, as text. Searched for rather than found
 * through the JPEG segments or HEIC items, because the motion properties sit
 * in the same packet either way and the text is plain ASCII where it matters.
 */
function xmpPackets(buf: Uint8Array): string[] {
  const text = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const packets: string[] = [];
  let from = 0;
  while (packets.length < 8) {
    const open = text.indexOf(XMP_OPEN, from, 'latin1');
    if (open < 0) break;
    const close = text.indexOf(XMP_CLOSE, open, 'latin1');
    if (close < 0) break;
    packets.push(text.toString('latin1', open, close + XMP_CLOSE.length));
    from = close + XMP_CLOSE.length;
  }
  return packets;
}

/**
 * A property's value, written either as an attribute (`Item:Length="12"`) or
 * as an element (`<Item:Length>12</Item:Length>`), under any namespace prefix.
 */
function property(xml: string, name: string): string | null {
  const attribute = new RegExp(`[\\s:]${name}\\s*=\\s*["']([^"']*)["']`).exec(xml);
  if (attribute) return attribute[1]!.trim();
  const element = new RegExp(`<(?:[\\w-]+:)?${name}>([^<]*)<`).exec(xml);
  return element ? element[1]!.trim() : null;
}

function integer(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

/** The motion-photo properties of a file's XMP. */
export function readMotionXmp(buf: Uint8Array): MotionXmp {
  const result: MotionXmp = { motionPhoto: null, microVideoOffset: null, items: [] };
  for (const xml of xmpPackets(buf)) {
    result.motionPhoto ??= integer(property(xml, 'MotionPhoto')) ?? integer(property(xml, 'MicroVideo'));
    result.microVideoOffset ??= integer(property(xml, 'MicroVideoOffset'));
    if (result.items.length === 0) result.items = containerItems(xml);
  }
  return result;
}

function containerItems(xml: string): ContainerItem[] {
  const directory = /<((?:[\w-]+:)?)Directory\b[^>]*>([\s\S]*?)<\/\1Directory>/.exec(xml);
  if (!directory) return [];
  return directory[2]!
    .split(/<rdf:li\b/)
    .slice(1)
    .map((chunk) => ({
      mime: property(chunk, 'Mime') ?? '',
      semantic: property(chunk, 'Semantic') ?? '',
      length: integer(property(chunk, 'Length')) ?? 0,
      padding: integer(property(chunk, 'Padding')) ?? 0,
    }));
}

/**
 * Where the directory says the clip starts. Items after the picture are laid
 * end to end, each followed by its padding, the last one ending the file; so
 * the clip begins at the end of the file less everything from it onwards.
 */
function containerOffsets(items: ContainerItem[], fileLength: number): number[] {
  const index = items.findIndex(
    (item, i) => i > 0 && (item.semantic === 'MotionPhoto' || item.mime.startsWith('video/')),
  );
  if (index < 0) return [];
  const clip = items[index]!;
  if (clip.length <= 0) return [];
  let fromEnd = 0;
  for (let i = index; i < items.length; i++) fromEnd += items[i]!.length + items[i]!.padding;
  // Some writers count the padding before an item rather than after it; the
  // MP4 check settles which.
  const withoutOwnPadding = fromEnd - clip.padding;
  return [fileLength - fromEnd, fileLength - withoutOwnPadding, fileLength - fromEnd + clip.padding];
}

// ---------------------------------------------------------------------------
// Other clues
// ---------------------------------------------------------------------------

const SAMSUNG_MARKER = 'MotionPhoto_Data';

/** Every occurrence of `needle` in `buf`, first to last, capped. */
function occurrences(buf: Uint8Array, needle: string, limit = 64): number[] {
  const haystack = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const found: number[] = [];
  let at = haystack.indexOf(needle, 0, 'latin1');
  while (at >= 0 && found.length < limit) {
    found.push(at);
    at = haystack.indexOf(needle, at + 1, 'latin1');
  }
  return found;
}

/** Where an `mpvd` box at the top level of a HEIC puts its contents. */
function mpvdOffsets(buf: Uint8Array): number[] {
  const first = readBox(buf, 0, buf.length);
  if (!first || first.type !== 'ftyp') return [];
  const offsets: number[] = [];
  let at = 0;
  while (at < buf.length) {
    const box = readBox(buf, at, buf.length);
    if (!box) break;
    if (box.type === 'mpvd') offsets.push(box.start + box.headerSize);
    at = box.end;
  }
  return offsets;
}

// ---------------------------------------------------------------------------

/**
 * The clip in a motion photo, or null for an ordinary still (or one whose
 * XMP says outright that it should be shown as one).
 */
export function findMotionClip(buf: Uint8Array): MotionClip | null {
  const xmp = readMotionXmp(buf);
  // `MotionPhoto="0"`: the file keeps a clip but asks to be shown still, which
  // is what editing apps write when someone turns the motion off.
  if (xmp.motionPhoto === 0) return null;

  const candidates: [MotionSource, number][] = [
    ...containerOffsets(xmp.items, buf.length).map((at): [MotionSource, number] => ['container', at]),
    ...(xmp.microVideoOffset ? [['micro-video', buf.length - xmp.microVideoOffset] as [MotionSource, number]] : []),
    ...occurrences(buf, SAMSUNG_MARKER).map((at): [MotionSource, number] => ['samsung', at + SAMSUNG_MARKER.length]),
    ...mpvdOffsets(buf).map((at): [MotionSource, number] => ['mpvd', at]),
  ];

  const tried = new Set<number>();
  for (const [source, offset] of candidates) {
    if (tried.has(offset)) continue;
    tried.add(offset);
    const mp4 = mp4At(buf, offset);
    if (mp4) return { offset, ...mp4, source };
  }

  // No clue led anywhere: look for an MP4 anywhere past the start.
  for (const at of occurrences(buf, 'ftyp', 256)) {
    const offset = at - 4;
    if (tried.has(offset)) continue;
    const mp4 = mp4At(buf, offset);
    if (mp4) return { offset, ...mp4, source: 'scan' };
  }
  return null;
}
