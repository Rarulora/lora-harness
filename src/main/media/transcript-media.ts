import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { MEDIA_EXTENSIONS } from '../../shared/media';
import { isRecord } from '../util/fs';

interface Place {
  offset: number;
  length: number;
  /** Which of the pictures in that message it is. */
  index: number;
}

const ENDING = new RegExp(String.raw`\.(?:${MEDIA_EXTENSIONS})(?!\w|\.\w)`, 'gi');
const FULL_PATH = /[a-z]:\/[^<>"|?*\n:]+$/i;
const WORD_PATH = /[^\s<>"'|?*:()[\]\x60,;=]+$/;
const MAX_LENGTH = 600;

/**
 * What one conversation says about pictures and videos. Claude Code moves and deletes its copies of pasted pictures,
 * but the conversation keeps them. Transcripts can be hundreds of megabytes, so only positions are remembered and only
 * the new lines are read.
 */
export class TranscriptMedia {
  private readonly pasted = new Map<number, Place>();
  /** By file name in lower case: the paths it was mentioned with, the newest last. */
  private readonly mentioned = new Map<string, Set<string>>();
  /** The working directories of the conversation. */
  readonly folders = new Set<string>();
  private offset = 0;
  private reading: Promise<void> = Promise.resolve();

  constructor(private readonly path: string) {}

  /** Reads what was added since the last time. */
  update(): Promise<void> {
    this.reading = this.reading.then(() => this.read()).catch(() => undefined);
    return this.reading;
  }

  /** The newest first. */
  pathsOf(name: string): string[] {
    return [...(this.mentioned.get(name.toLowerCase()) ?? [])].reverse();
  }

  async picture(pasteId: number): Promise<{ type: string; data: Buffer } | null> {
    const place = this.pasted.get(pasteId);
    if (!place) return null;
    const file = await open(this.path, 'r');
    try {
      const buffer = Buffer.alloc(place.length);
      await file.read(buffer, 0, place.length, place.offset);
      const source = picturesOf(JSON.parse(buffer.toString('utf8')))[place.index];
      if (!source || typeof source.data !== 'string') return null;
      return { type: String(source.media_type), data: Buffer.from(source.data, 'base64') };
    } finally {
      await file.close();
    }
  }

  private async read(): Promise<void> {
    const { size } = await stat(this.path);
    if (size < this.offset) {
      this.offset = 0;
      this.pasted.clear();
      this.mentioned.clear();
    }
    if (size === this.offset) return;
    let parts: Buffer[] = [];
    for await (const chunk of createReadStream(this.path, { start: this.offset, highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer>) {
      let from = 0;
      for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, from)) {
        const line = Buffer.concat([...parts, chunk.subarray(from, end)]);
        parts = [];
        from = end + 1;
        this.readLine(line);
        this.offset += line.length + 1;
      }
      if (from < chunk.length) parts.push(chunk.subarray(from));
    }
  }

  private readLine(line: Buffer): void {
    const raw = line.toString('utf8');
    if (raw.includes('"imagePasteIds"')) this.readPasted(raw, line.length);
    const cwd = /"cwd":("(?:[^"\\]|\\.)*")/.exec(raw)?.[1];
    if (cwd) this.folders.add(JSON.parse(cwd) as string);
    let from = 0;
    // Looking back from each ending is many times faster than looking for whole paths in megabytes of text.
    for (const { index, 0: ending } of raw.matchAll(ENDING)) {
      const end = index + ending.length;
      const before = raw.slice(Math.max(from, end - MAX_LENGTH), end);
      from = end;
      // Paths in tool calls are escaped once, those in quoted output twice.
      const text = before.replace(/\\\\/g, '/').replace(/\\["nrt]/g, '\n').replace(/\/{2,}/g, '/');
      for (const pattern of [WORD_PATH, FULL_PATH]) this.mention(pattern.exec(text)?.[0]);
    }
  }

  private mention(path: string | undefined): void {
    if (!path) return;
    const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
    const paths = this.mentioned.get(name) ?? new Set();
    paths.delete(path);
    paths.add(path);
    this.mentioned.set(name, paths);
  }

  private readPasted(raw: string, length: number): void {
    try {
      const line: unknown = JSON.parse(raw);
      if (!isRecord(line) || line.type !== 'user' || !Array.isArray(line.imagePasteIds)) return;
      const count = picturesOf(line).length;
      line.imagePasteIds.forEach((id: unknown, index) => {
        if (typeof id === 'number' && index < count) this.pasted.set(id, { offset: this.offset, length, index });
      });
    } catch {
      // Not a whole line.
    }
  }
}

function picturesOf(line: unknown): Record<string, unknown>[] {
  if (!isRecord(line) || !isRecord(line.message) || !Array.isArray(line.message.content)) return [];
  return line.message.content
    .filter((part): part is Record<string, unknown> => isRecord(part) && part.type === 'image')
    .map(({ source }) => (isRecord(source) ? source : {}));
}
