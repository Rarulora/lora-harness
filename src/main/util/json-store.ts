import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const ATTEMPTS = 6;

/** A virus scanner or a backup program can hold a file for a moment, so a refused call is tried again for up to 0.3 seconds. */
function persist<T>(run: () => T): T {
  for (let attempt = 1; ; attempt++) {
    try {
      return run();
    } catch (error) {
      const { code = '' } = error as NodeJS.ErrnoException;
      if (attempt === ATTEMPTS || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 * 2 ** attempt);
    }
  }
}

/** A small JSON file kept in memory and written atomically. */
export class JsonStore<T extends object> {
  private value: T;

  constructor(
    private readonly path: string,
    defaults: T,
  ) {
    this.value = { ...defaults, ...this.read() };
  }

  private read(): Partial<T> {
    let text: string;
    try {
      text = persist(() => readFileSync(this.path, 'utf8'));
    } catch {
      return {};
    }
    try {
      const parsed: unknown = JSON.parse(text);
      return parsed && typeof parsed === 'object' ? (parsed as Partial<T>) : {};
    } catch {
      // The next change writes over this file. Keep what was in it, for example the list of accounts.
      try {
        copyFileSync(this.path, `${this.path}.broken`);
      } catch {
        // Nothing more to save.
      }
      return {};
    }
  }

  get(): Readonly<T> {
    return this.value;
  }

  set(patch: Partial<T>): void {
    this.value = { ...this.value, ...patch };
    mkdirSync(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, JSON.stringify(this.value, null, 2));
    persist(() => renameSync(temporary, this.path));
  }
}