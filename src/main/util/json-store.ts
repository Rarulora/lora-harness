import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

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
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.path, 'utf8'));
      return parsed && typeof parsed === 'object' ? (parsed as Partial<T>) : {};
    } catch {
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
    renameSync(temporary, this.path);
  }
}
