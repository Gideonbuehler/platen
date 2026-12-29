import { Sha256 } from './sha256';

/** Read in pieces, so a large video never sits in memory whole. */
const CHUNK = 8 * 1024 * 1024;

/** The browser's own hashing is several times faster, where it is available:
 *  HTTPS pages only, and only for a file that can be read in one go. */
const NATIVE_LIMIT = 64 * 1024 * 1024;

async function checksumOf(file: File): Promise<string> {
  if (globalThis.crypto?.subtle && file.size <= NATIVE_LIMIT) {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  const hash = new Sha256();
  for (let offset = 0; offset < file.size; offset += CHUNK) {
    hash.update(new Uint8Array(await file.slice(offset, offset + CHUNK).arrayBuffer()));
  }
  return hash.hex();
}

const reply = self.postMessage.bind(self) as (message: unknown) => void;

self.onmessage = async (event: MessageEvent<{ id: number; file: File }>) => {
  const { id, file } = event.data;
  try {
    reply({ id, checksum: await checksumOf(file) });
  } catch {
    // Unreadable; the upload itself explains that better than a hash can.
    reply({ id, checksum: null });
  }
};
