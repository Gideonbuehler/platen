import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** Mirrors the server's list (server/src/lib/media-types.ts). */
const MEDIA =
  /\.(jpe?g|png|gif|webp|hei[cf]|avif|tiff?|bmp|arw|cr[23]|nef|nrw|dng|raf|orf|rw2|pef|srw|mp4|m4v|mov|avi|mkv|webm|3gp|mts|m2ts)$/i;

/** Hidden folders, the recycle bin, and what other apps keep for themselves. */
const SKIPPED_FOLDER = /^(\.|\$|System Volume Information$|node_modules$|@eaDir$|__MACOSX$)|\.(photoslibrary|lrdata)$/i;

export interface FoundFile {
  path: string;
  size: number;
  modified: number;
}

export interface Scan {
  files: FoundFile[];
  /** Folders that could not be read, a drive that is not plugged in included. */
  unreadable: string[];
}

/** Every photo and video under these folders, each once. */
export async function scanFolders(roots: string[], stopped: () => boolean = () => false): Promise<Scan> {
  const files = new Map<string, FoundFile>();
  const unreadable: string[] = [];

  const walk = async (folder: string): Promise<void> => {
    if (stopped()) return;
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      unreadable.push(folder);
      return;
    }
    for (const entry of entries) {
      const path = join(folder, entry.name);
      // Links are not followed: they lead in circles, or out of the folder.
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDER.test(entry.name)) await walk(path);
      } else if (entry.isFile() && MEDIA.test(entry.name) && !entry.name.startsWith('.')) {
        const info = await stat(path).catch(() => null);
        if (info && info.size > 0) files.set(path, { path, size: info.size, modified: Math.round(info.mtimeMs) });
      }
    }
  };
  for (const root of roots) await walk(root);
  return { files: [...files.values()], unreadable };
}
