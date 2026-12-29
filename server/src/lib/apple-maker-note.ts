/**
 * Apple's content identifier, from the maker note in an iPhone photo.
 *
 * A Live Photo is two files, and the same UUID in both is what makes them
 * one. In the still it sits in Apple's private EXIF block: "Apple iOS", a
 * version, a byte order, then an ordinary TIFF directory whose offsets count
 * from the start of the block.
 */
const HEADER = 'Apple iOS\0';
const CONTENT_IDENTIFIER = 0x0011;
const ASCII = 2;

export function appleContentId(note: Uint8Array): string | null {
  const buf = Buffer.from(note.buffer, note.byteOffset, note.byteLength);
  if (buf.length < 16 || buf.toString('latin1', 0, HEADER.length) !== HEADER) return null;

  const little = buf.toString('latin1', 12, 14) === 'II';
  const u16 = (at: number) => (little ? buf.readUInt16LE(at) : buf.readUInt16BE(at));
  const u32 = (at: number) => (little ? buf.readUInt32LE(at) : buf.readUInt32BE(at));

  const count = u16(14);
  for (let i = 0; i < count; i++) {
    const entry = 16 + i * 12;
    if (entry + 12 > buf.length) return null;
    if (u16(entry) !== CONTENT_IDENTIFIER || u16(entry + 2) !== ASCII) continue;
    const length = u32(entry + 4);
    const at = length <= 4 ? entry + 8 : u32(entry + 8);
    if (at + length > buf.length) return null;
    return normalizeContentId(buf.toString('latin1', at, at + length));
  }
  return null;
}

/** Trimmed and in one case, so the two halves compare equal. */
export function normalizeContentId(value: string | undefined): string | null {
  const id = value?.replace(/\0.*$/s, '').trim().toUpperCase();
  return id && /^[0-9A-F-]{16,64}$/.test(id) ? id : null;
}
