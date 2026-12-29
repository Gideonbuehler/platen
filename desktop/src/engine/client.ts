import { createHash } from 'node:crypto';
import { createReadStream, openAsBlob } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename } from 'node:path';
import type { FoundFile } from './files.js';

export interface Session {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export const toSession = (tokens: Tokens): Session => ({
  accessToken: tokens.accessToken,
  refreshToken: tokens.refreshToken,
  expiresAt: Date.now() + (tokens.expiresIn - 60) * 1000,
});

export class ServerError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
  /** The server is not there, as opposed to refusing. */
  get unreachable(): boolean {
    return this.status === 0 || this.status === 502 || this.status === 503 || this.status === 504;
  }
}

/** Files from this size go in pieces, and carry on after an interruption. */
const PIECES_FROM = 8 * 1024 * 1024;
/** Small, so that progress shows and a slow connection finishes each in time. */
const PIECE = 4 * 1024 * 1024;
const PIECE_TIMEOUT = 3 * 60_000;
const CALL_TIMEOUT = 60_000;
/** For answers that wait on a large file being checked and stored. */
const STORE_TIMEOUT = 10 * 60_000;

/** Reads the file through once; a 4 GB video never sits in memory. */
export async function checksumOf(path: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024, signal })) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export class Client {
  private renewing: Promise<void> | null = null;

  constructor(
    private readonly server: string,
    private session: Session,
    /** Called with each new session, before it is used; with null when the server ends it. */
    private readonly onSession: (session: Session | null) => void | Promise<void>,
  ) {}

  /** Every refresh token works once, so calls that need a new one share it. */
  private renew(): Promise<void> {
    this.renewing ??= (async () => {
      const response = await this.send('POST', '/api/auth/refresh', {
        body: JSON.stringify({ refreshToken: this.session.refreshToken }),
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) {
        const error = await toError(response);
        if (error.status === 401) await this.onSession(null);
        throw error;
      }
      this.session = toSession((await response.json()) as Tokens);
      await this.onSession(this.session);
    })().finally(() => (this.renewing = null));
    return this.renewing;
  }

  private async send(
    method: string,
    path: string,
    init: { body?: BodyInit; headers?: Record<string, string>; timeout?: number; signal?: AbortSignal },
  ): Promise<Response> {
    const timeout = AbortSignal.timeout(init.timeout ?? CALL_TIMEOUT);
    try {
      return await fetch(this.server + path, {
        method,
        body: init.body,
        headers: init.headers,
        signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
      });
    } catch (error) {
      if (init.signal?.aborted) throw error;
      throw new ServerError(0, 'unreachable', 'The server cannot be reached.');
    }
  }

  private async call<T>(method: string, path: string, init: Parameters<Client['send']>[2] = {}): Promise<T> {
    if (this.session.expiresAt <= Date.now()) await this.renew();
    const attempt = () =>
      this.send(method, path, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${this.session.accessToken}` },
      });
    let response = await attempt();
    if (response.status === 401) {
      await this.renew();
      response = await attempt();
    }
    if (!response.ok) throw await toError(response);
    return (response.status === 204 ? undefined : await response.json()) as T;
  }

  private json<T>(method: string, path: string, body: unknown, signal?: AbortSignal, timeout?: number): Promise<T> {
    return this.call(method, path, {
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
      signal,
      timeout,
    });
  }

  /** Whether the server itself answers. */
  async reachable(): Promise<boolean> {
    try {
      return (await this.send('GET', '/api/server/info', { timeout: 10_000 })).ok;
    } catch {
      return false;
    }
  }

  /**
   * Those the server has, the ones in its trash included: a photo deleted in
   * Platen must not come back because it is still in the folder.
   */
  async stored(checksums: string[], signal?: AbortSignal): Promise<Set<string>> {
    const { existing } = await this.json<{ existing: Record<string, string> }>(
      'POST',
      '/api/assets/check',
      { checksums },
      signal,
    );
    return new Set(Object.keys(existing));
  }

  report(deviceId: string, body: unknown): Promise<unknown> {
    return this.json('PUT', `/api/uploads/${encodeURIComponent(deviceId)}`, body);
  }

  /** Revokes the session, as well as can be done. */
  async signOut(): Promise<void> {
    await this.send('POST', '/api/auth/logout', {
      body: JSON.stringify({ refreshToken: this.session.refreshToken }),
      headers: { 'Content-Type': 'application/json' },
      timeout: 10_000,
    }).catch(() => {});
  }

  async upload(
    file: FoundFile,
    checksum: string,
    onProgress: (fraction: number) => void,
    signal?: AbortSignal,
  ): Promise<{ duplicate: boolean }> {
    const takenAt = new Date(file.modified).toISOString();
    if (file.size < PIECES_FROM) {
      const form = new FormData();
      form.append('takenAt', takenAt);
      form.append('file', await openAsBlob(file.path), basename(file.path));
      return this.call('POST', '/api/assets/upload', { body: form, signal, timeout: STORE_TIMEOUT });
    }

    for (let confused = 0; ; confused++) {
      const start = await this.json<{ id: string; received: number; result?: { duplicate: boolean } }>(
        'POST',
        '/api/assets/uploads',
        { checksum, size: file.size, filename: basename(file.path), takenAt },
        signal,
      );
      if (start.result) return start.result;
      const handle = await open(file.path);
      try {
        let offset = start.received;
        const piece = Buffer.allocUnsafe(PIECE);
        while (offset < file.size) {
          onProgress(offset / file.size);
          const { bytesRead } = await handle.read(piece, 0, Math.min(PIECE, file.size - offset), offset);
          if (bytesRead === 0) throw new ServerError(422, 'changed', 'The file changed while it was being sent.');
          const { received } = await this.call<{ received: number }>(
            'PUT',
            `/api/assets/uploads/${start.id}?offset=${offset}`,
            {
              body: piece.subarray(0, bytesRead),
              headers: { 'Content-Type': 'application/octet-stream' },
              signal,
              timeout: PIECE_TIMEOUT,
            },
          );
          offset = received;
        }
        onProgress(1);
        return await this.json('POST', `/api/assets/uploads/${start.id}/complete`, {}, signal, STORE_TIMEOUT);
      } catch (error) {
        // The server lost track, or an earlier request is still being dealt
        // with: it knows best how far it is, so ask again.
        const { status } = error as ServerError;
        if ((status !== 409 && status !== 404) || confused >= 20) throw error;
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      } finally {
        await handle.close();
      }
    }
  }
}

async function toError(response: Response): Promise<ServerError> {
  const body = (await response.json().catch(() => null)) as { error?: string; message?: string } | null;
  return new ServerError(
    response.status,
    body?.error ?? 'failed',
    body?.message ?? `The server answered with an error (${response.status}).`,
  );
}
