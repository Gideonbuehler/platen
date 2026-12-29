/**
 * Turns a drop into a flat list of real files.
 *
 * `DataTransfer.files` is a trap for folder drops: the browser puts the folder
 * itself in the list as a zero-byte entry with no MIME type, and any attempt to
 * read it fails — which surfaces as a generic network error at send time, with
 * nothing to suggest the real cause. The Entries API is the only way to walk
 * into a dropped directory.
 */

interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, failure: (error: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: FileSystemEntryLike[]) => void,
      failure: (error: unknown) => void,
    ) => void;
  };
}

/** Guard against a pathological drop (a symlink loop, or someone's entire home
 *  directory) turning into an unbounded walk. Reaching it is reported. */
const MAX_FILES = 100_000;
const MAX_DEPTH = 32;

export interface DroppedFiles {
  /** Photos and videos only; whatever else the folders held is ignored. */
  files: File[];
  /** The most files one drop can hold, when this one was cut off there. */
  limit: number | null;
  /** Files and folders the browser could not open. */
  unreadable: number;
}

/** What browsers leave untyped, RAW above all. Mirrors the server's list. */
const MEDIA_EXTENSION =
  /\.(jpe?g|png|gif|webp|hei[cf]|avif|tiff?|bmp|arw|cr[23]|nef|nrw|dng|raf|orf|rw2|pef|srw|mp4|m4v|mov|avi|mkv|webm|3gp|mts|m2ts)$/i;

/** Keeps a folder's Thumbs.db and the like from being sent and refused. */
export const isMediaFile = (file: File): boolean =>
  file.type.startsWith('image/') || file.type.startsWith('video/') || MEDIA_EXTENSION.test(file.name);

function entryToFile(entry: FileSystemEntryLike): Promise<File | null> {
  return new Promise((resolve) => {
    if (!entry.file) return resolve(null);
    entry.file(
      (file) => resolve(file),
      () => resolve(null),
    );
  });
}

/** readEntries hands back at most 100 entries per call, so it must be drained
 *  in a loop until it returns nothing. Missing this silently truncates any
 *  folder with more than 100 photos in it — which is most of them. */
function readAllEntries(
  entry: FileSystemEntryLike,
  onError: () => void,
): Promise<FileSystemEntryLike[]> {
  return new Promise((resolve) => {
    const reader = entry.createReader?.();
    if (!reader) return resolve([]);

    const collected: FileSystemEntryLike[] = [];
    const readBatch = (): void => {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) return resolve(collected);
          collected.push(...batch);
          readBatch();
        },
        () => {
          onError();
          resolve(collected);
        },
      );
    };
    readBatch();
  });
}

async function walk(
  entry: FileSystemEntryLike,
  out: DroppedFiles,
  depth: number,
  maxFiles: number,
): Promise<void> {
  if (out.limit !== null) return;

  if (entry.isFile) {
    const file = await entryToFile(entry);
    if (!file) out.unreadable++;
    else if (!isMediaFile(file)) return;
    else if (out.files.length >= maxFiles) out.limit = maxFiles;
    else out.files.push(file);
    return;
  }

  if (entry.isDirectory) {
    if (depth > MAX_DEPTH) {
      out.unreadable++;
      return;
    }
    for (const child of await readAllEntries(entry, () => out.unreadable++)) {
      await walk(child, out, depth + 1, maxFiles);
    }
  }
}

/**
 * Must be called with the entries captured synchronously from the drop event —
 * a DataTransfer is emptied as soon as the handler returns, so anything read
 * after the first `await` comes back empty.
 */
export async function expandDroppedEntries(
  entries: (FileSystemEntryLike | null)[],
  maxFiles = MAX_FILES,
): Promise<DroppedFiles> {
  const out: DroppedFiles = { files: [], limit: null, unreadable: 0 };
  for (const entry of entries) {
    if (entry) await walk(entry, out, 0, maxFiles);
  }
  return out;
}

/** Grabs the entries out of a drop event before the DataTransfer is neutered. */
export function captureEntries(dataTransfer: DataTransfer): (FileSystemEntryLike | null)[] {
  return Array.from(dataTransfer.items ?? []).map((item) => {
    const get = (item as unknown as { webkitGetAsEntry?: () => FileSystemEntryLike | null })
      .webkitGetAsEntry;
    return typeof get === 'function' ? get.call(item) : null;
  });
}
