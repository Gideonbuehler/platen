/** How a file gets to the server: whole when small, in pieces when large. */
import type { PartialUploadStart, UploadResult } from '@platen/shared';

/** From this size a file goes in pieces. Below it, starting over costs less than asking first. */
export const PIECES_FROM = 8 * 1024 * 1024;

/** Nothing sent for this long and the connection is dead, whatever the browser believes. */
const STALLED_MS = 45_000;
/** Once all is sent the server may need a while to store it. */
const ANSWER_MS = 180_000;

export class TransferError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'TransferError';
  }
}

/**
 * XHR rather than fetch, which still cannot report upload progress. A phone
 * that changes network can leave a request hanging for many minutes, so one
 * that makes no progress is given up on.
 */
export function xhrSend<T>(options: {
  method: string;
  url: string;
  body: XMLHttpRequestBodyInit;
  headers: Record<string, string>;
  /** What to call it in an error. */
  name: string;
  onProgress?: (sent: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<T> {
  const { method, url, body, headers, name, onProgress, signal } = options;
  return new Promise((resolve, reject) => {
    const cancelled = () => new TransferError(0, 'aborted', 'Upload cancelled.');
    if (signal?.aborted) return reject(cancelled());

    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);

    const lost = () =>
      reject(
        new TransferError(
          0,
          'network_error',
          `Lost the connection while uploading "${name}". The server may have restarted, or the file became unreadable mid-transfer.`,
        ),
      );
    let watchdog: ReturnType<typeof setTimeout>;
    const expect = (ms: number) => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        lost();
        xhr.abort();
      }, ms);
    };
    expect(STALLED_MS);

    xhr.upload.addEventListener('progress', (event) => {
      expect(event.loaded >= event.total ? ANSWER_MS : STALLED_MS);
      if (event.lengthComputable) onProgress?.(event.loaded, event.total);
    });
    xhr.upload.addEventListener('load', () => expect(ANSWER_MS));

    xhr.addEventListener('load', () => {
      let answer: unknown;
      try {
        answer = JSON.parse(xhr.responseText);
      } catch {
        /* a proxy's error page, say */
      }
      if (xhr.status >= 200 && xhr.status < 300 && answer) return resolve(answer as T);
      const detail = answer as { error?: string; message?: string } | undefined;
      reject(
        new TransferError(
          xhr.status,
          detail?.error ?? 'upload_failed',
          detail?.message ?? `Upload failed (${xhr.status}).`,
        ),
      );
    });
    xhr.addEventListener('error', lost);
    xhr.addEventListener('abort', () => reject(cancelled()));

    const stop = () => xhr.abort();
    signal?.addEventListener('abort', stop);
    xhr.addEventListener('loadend', () => {
      clearTimeout(watchdog);
      signal?.removeEventListener('abort', stop);
    });
    xhr.send(body);
  });
}

export interface PieceSteps {
  begin: () => Promise<PartialUploadStart>;
  /** Resolves to how much of the file the server now has. */
  put: (id: string, offset: number, piece: Blob, onSent: (bytes: number) => void) => Promise<number>;
  complete: (id: string) => Promise<UploadResult>;
  sleep?: (ms: number) => Promise<void>;
}

/** How often to ask the server where it is before calling it a failure. */
const MAX_CONFUSED = 5;
const MAX_FINISHING = 60;

/**
 * Sends a file in pieces, from wherever the server says it got to. If this
 * throws, calling it again goes on from there.
 */
export async function sendInPieces(
  file: Blob,
  steps: PieceSteps,
  onProgress?: (fraction: number) => void,
): Promise<UploadResult> {
  const sleep = steps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let confused = 0;
  let finishing = 0;

  for (;;) {
    const start = await steps.begin();
    if (start.result) return start.result;
    let offset = start.received;
    try {
      onProgress?.(offset / file.size);
      while (offset < file.size) {
        const from = offset;
        offset = await steps.put(start.id, from, file.slice(from, from + start.chunkSize), (sent) =>
          onProgress?.(Math.min(1, (from + sent) / file.size)),
        );
        confused = 0;
      }
      return await steps.complete(start.id);
    } catch (error) {
      const { status, code } = error as { status?: number; code?: string };
      // An earlier request is still being dealt with, or the server lost track:
      // it knows best how far it is, so ask again.
      if (code === 'finishing' && finishing++ < MAX_FINISHING) await sleep(3_000);
      else if ((status === 409 || status === 404) && confused++ < MAX_CONFUSED) await sleep(1_000);
      else throw error;
    }
  }
}
