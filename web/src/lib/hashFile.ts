/** Hashes files off the main thread, so browsing stays smooth meanwhile. */
let worker: Worker | null = null;
let nextId = 0;
const waiting = new Map<number, (checksum: string | null) => void>();

/** Stops any hashing under way; whoever was waiting gets null. */
export function cancelHashing(): void {
  worker?.terminate();
  worker = null;
  for (const resolve of waiting.values()) resolve(null);
  waiting.clear();
}

/** The file's SHA-256, or null when it could not be worked out. */
export function hashFile(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      if (!worker) {
        worker = new Worker(new URL('./hash.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (event: MessageEvent<{ id: number; checksum: string | null }>) => {
          waiting.get(event.data.id)?.(event.data.checksum);
          waiting.delete(event.data.id);
        };
        worker.onerror = cancelHashing;
      }
      const id = nextId++;
      waiting.set(id, resolve);
      worker.postMessage({ id, file });
    } catch {
      resolve(null);
    }
  });
}
