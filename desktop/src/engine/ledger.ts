import { readFile, rename, writeFile } from 'node:fs/promises';
import type { FoundFile } from './files.js';

/**
 * Which files have been dealt with, by path, size and time of change, so that
 * looking through a folder again costs no more than listing it. Losing this
 * file costs time only: the server still knows what it has.
 */
export class Ledger {
  private done = new Map<string, [size: number, modified: number]>();
  private saving: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly path: string) {}

  async load(): Promise<void> {
    try {
      this.done = new Map(Object.entries(JSON.parse(await readFile(this.path, 'utf8')) as Record<string, [number, number]>));
    } catch {
      this.done = new Map();
    }
  }

  has(file: FoundFile): boolean {
    const known = this.done.get(file.path);
    return known !== undefined && known[0] === file.size && known[1] === file.modified;
  }

  add(file: FoundFile): void {
    this.done.set(file.path, [file.size, file.modified]);
    this.saving ??= setTimeout(() => void this.save().catch(() => {}), 5_000);
  }

  /** For another account, which may have none of it. */
  async clear(): Promise<void> {
    this.done.clear();
    await this.save();
  }

  async save(): Promise<void> {
    if (this.saving) clearTimeout(this.saving);
    this.saving = null;
    // In two steps, so that losing power halfway leaves the old one whole.
    await writeFile(`${this.path}.new`, JSON.stringify(Object.fromEntries(this.done)));
    await rename(`${this.path}.new`, this.path);
  }
}
