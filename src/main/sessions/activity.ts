import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import type { ActivityCount } from '../../shared/types';
import { endsWithNewline, isRecord, readJson } from '../util/fs';
import type { SearchFile } from './search';
import { promptText } from './transcript';

const VERSION = 1;
const KEPT_MS = 400 * 86_400_000;
/** A crash or an early end loses no more than this many conversations. */
const SAVE_EVERY = 25;

interface Reading {
  size: number;
  /** When the user sent each message, as epoch milliseconds. */
  times: number[];
}

/** When the user sent the message in one line of a transcript, or null for every other kind of line. */
function sentAt(raw: string): number | null {
  // Cheap checks first: nearly all lines are answers and tool results.
  if (!raw.includes('"type":"user"') || raw.includes('"type":"tool_result"')) return null;
  try {
    const line: unknown = JSON.parse(raw);
    if (!isRecord(line) || promptText(line) === null) return null;
    const time = Date.parse(String(line.timestamp));
    return Number.isNaN(time) ? null : time;
  } catch {
    return null;
  }
}

/** Remembers when the user wrote in each conversation. Runs on the search worker and reads only what is new. */
export class ActivityIndex {
  private readings: Record<string, Reading> = {};
  private loading: Promise<void> | null = null;
  private running = false;
  private pending = 0;

  constructor(private readonly path: string) {}

  /** What is known right now. Whatever is not known yet is read in the background, and counted in `pending`. */
  async look(files: SearchFile[]): Promise<{ times: Record<string, number[]>; pending: number }> {
    this.loading ??= readJson(this.path).then((saved) => {
      if (isRecord(saved) && saved.version === VERSION && isRecord(saved.readings)) this.readings = saved.readings as Record<string, Reading>;
    });
    await this.loading;
    if (!this.running) void this.update(files);
    return { times: Object.fromEntries(files.map(({ key }) => [key, this.readings[key]?.times ?? []])), pending: this.pending };
  }

  private async update(files: SearchFile[]): Promise<void> {
    const present = new Set(files.map(({ key }) => key));
    const gone = Object.keys(this.readings).filter((key) => !present.has(key));
    for (const key of gone) delete this.readings[key];
    const stale = files.filter(({ key, size }) => size > 0 && this.readings[key]?.size !== size).sort((a, b) => b.modifiedAt - a.modifiedAt);
    this.running = true;
    this.pending = stale.length;
    try {
      let unsaved = gone.length;
      for (const file of stale) {
        // A file that cannot be read now is tried again the next time.
        if (await this.read(file).catch(() => false)) unsaved++;
        this.pending--;
        if (unsaved >= SAVE_EVERY || (unsaved && !this.pending)) {
          await this.save();
          unsaved = 0;
        }
      }
      if (unsaved) await this.save();
    } catch {
      // Only a cache. It is built again when it could not be saved.
    } finally {
      this.pending = 0;
      this.running = false;
    }
  }

  private save(): Promise<void> {
    return writeFile(this.path, JSON.stringify({ version: VERSION, readings: this.readings }));
  }

  private async read({ key, path, size }: SearchFile): Promise<boolean> {
    // Claude Code may be in the middle of writing the last line.
    if (!(await endsWithNewline(path, size))) return false;
    const known = this.readings[key];
    const grown = known !== undefined && known.size < size;
    const since = Date.now() - KEPT_MS;
    const times = grown ? known.times.filter((time) => time >= since) : [];
    const input = createReadStream(path, { start: grown ? known.size : 0, end: size - 1, highWaterMark: 1024 * 1024 });
    for await (const raw of createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })) {
      const time = sentAt(raw);
      if (time !== null && time >= since) times.push(time);
    }
    this.readings[key] = { size, times };
    return true;
  }
}

function dayOf(time: number): string {
  const date = new Date(time);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Messages per local day and project. A conversation continued in another account is a copy, so its messages count once. */
export function countActivity(times: Record<string, number[]>, projectOf: (key: string) => string): ActivityCount[] {
  const seen = new Set<number>();
  const counts = new Map<string, ActivityCount>();
  for (const [key, own] of Object.entries(times)) {
    const project = own.length ? projectOf(key) : '';
    if (!project) continue;
    for (const time of own) {
      if (seen.has(time)) continue;
      seen.add(time);
      const day = dayOf(time);
      const id = `${day} ${project.toLowerCase()}`;
      const known = counts.get(id);
      if (known) known.count++;
      else counts.set(id, { day, project, count: 1 });
    }
  }
  return [...counts.values()];
}
