import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAX_SIZE = 512 * 1024;
const MAX_ENTRY = 4_000;

/** Errors of this app, in a file that stays on this computer. The previous file is kept once. */
export class Log {
  private readonly path: string;

  constructor(readonly folder: string) {
    this.path = join(folder, 'main.log');
  }

  /** The folder, which exists from here on. */
  ensureFolder(): string {
    mkdirSync(this.folder, { recursive: true });
    return this.folder;
  }

  error(where: string, error: unknown): void {
    const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
    try {
      mkdirSync(this.folder, { recursive: true });
      if ((statSync(this.path, { throwIfNoEntry: false })?.size ?? 0) > MAX_SIZE) renameSync(this.path, `${this.path}.old`);
      appendFileSync(this.path, `${new Date().toISOString()} ${where}: ${text.slice(0, MAX_ENTRY)}\n`);
    } catch {
      // An app that cannot write its log should still run.
    }
  }
}
