import { crc32 } from 'node:zlib';

/**
 * A zip of a few small files, stored as they are.
 *
 * Photos and videos are already compressed, so deflating them again costs time
 * and saves nothing. Built in memory: meant for a Live Photo's two halves, not
 * for whole albums, and it does not write the zip64 a 4 GB file would need.
 */
export function storeZip(files: { name: string; data: Buffer; modified: Date }[]): Buffer {
  const body: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;

  for (const { name, data, modified } of files) {
    // No folders: a name must not be able to climb out of where it is opened.
    const path = Buffer.from(name.replace(/[\\/]/g, '_'), 'utf8');

    // The fields a file's own header and its directory entry have in common.
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0); // zip 2.0
    shared.writeUInt16LE(0x0800, 2); // the name is UTF-8
    shared.writeUInt16LE(0, 4); // stored
    const year = Math.min(Math.max(modified.getUTCFullYear(), 1980), 2107);
    shared.writeUInt16LE(
      (modified.getUTCHours() << 11) | (modified.getUTCMinutes() << 5) | (modified.getUTCSeconds() >> 1),
      6,
    );
    shared.writeUInt16LE(((year - 1980) << 9) | ((modified.getUTCMonth() + 1) << 5) | modified.getUTCDate(), 8);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(data.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(path.length, 22);

    body.push(Buffer.from('PK\x03\x04', 'latin1'), shared, path, data);

    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(offset, 10);
    // "Made by" goes first in the directory only.
    directory.push(Buffer.from('PK\x01\x02\x14\0', 'latin1'), shared, rest, path);
    offset += 4 + shared.length + path.length + data.length;
  }

  const entries = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(entries.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, entries, end]);
}
