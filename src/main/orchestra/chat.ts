import { open, stat } from 'node:fs/promises';
import { type ChatItem, type ChatPage, type Glance, userPart } from '../../shared/orchestra';
import { isRecord } from '../util/fs';
import { toolDetail } from '../sessions/tool-detail';
import { withoutPasteTags } from '../sessions/transcript';

/** How much of the end of a transcript is read at first, and again for each step back. */
const CHUNK = 6 * 1024 * 1024;
const MAX_ITEMS = 1_500;
const MAX_TEXT = 60_000;
const TOOL_DETAIL = 300;
const NEWLINE = 0x0a;
/** Claude Code notes this when a request was refused or somebody pressed Escape. */
const INTERRUPTED = 'Interrupted';
const PICTURES = /^image\/(png|jpeg|gif|webp)$/;

interface Conversation {
  /** Where the first line that is known starts, and where the last complete one ends. */
  start: number;
  end: number;
  items: ChatItem[];
  /** The user went back to older messages, so nothing is dropped any more. */
  back?: boolean;
}

type Record_ = Record<string, unknown>;

/** Every picture in a message, also those that a tool gave back. */
function picturesOf(line: Record_): { type: string; data: string }[] {
  const found: { type: string; data: string }[] = [];
  const look = (content: unknown) => {
    if (!Array.isArray(content)) return;
    for (const part of content) {
      if (!isRecord(part)) continue;
      if (part.type === 'tool_result') look(part.content);
      const { source } = part;
      if (part.type !== 'image' || !isRecord(source) || source.type !== 'base64') continue;
      if (typeof source.data === 'string' && PICTURES.test(String(source.media_type))) found.push({ type: String(source.media_type), data: source.data });
    }
  };
  if (isRecord(line.message)) look(line.message.content);
  return found;
}

/** The items of one line of a transcript. `position` is where the line starts, which makes the ids. */
function itemsOf(raw: string, position: number): ChatItem[] {
  if (!raw.includes('"type":"user"') && !raw.includes('"type":"assistant"')) return [];
  let line: unknown;
  try {
    line = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isRecord(line) || line.isSidechain === true || !isRecord(line.message)) return [];
  const at = Date.parse(String(line.timestamp)) || 0;
  const { content } = line.message;
  const base = { at, tool: '', images: 0 };
  if (line.type === 'user') {
    const images = picturesOf(line).length;
    const parts = Array.isArray(content) ? content.filter(isRecord) : [];
    if (parts.some((part) => part.type === 'tool_result')) return images ? [{ ...base, id: `${position}`, from: 'tool', text: '', images }] : [];
    const text = withoutPasteTags(typeof content === 'string' ? content : parts.map((part) => (part.type === 'text' ? String(part.text) : '')).join('\n')).trim();
    if (line.isMeta === true || /^(<|Caveat:)/.test(text)) return [];
    if (text.startsWith('[Request interrupted by user')) return [{ ...base, id: `${position}`, from: 'tool', tool: INTERRUPTED, text: '' }];
    const own = userPart(text).trim();
    return own || images ? [{ ...base, id: `${position}`, from: 'user', text: own.slice(0, MAX_TEXT), images }] : [];
  }
  if (line.type !== 'assistant' || !Array.isArray(content)) return [];
  const items: ChatItem[] = [];
  for (const [index, part] of content.entries()) {
    if (!isRecord(part)) continue;
    const id = `${position}.${index}`;
    if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) items.push({ ...base, id, from: 'claude', text: part.text.trim().slice(0, MAX_TEXT) });
    if (part.type === 'tool_use') items.push({ ...base, id, from: 'tool', tool: String(part.name), text: toolDetail(part.input, TOOL_DETAIL) });
  }
  return items;
}

/** Reads conversations for the chat: the end first, then only what is new. */
export class ChatReader {
  private readonly known = new Map<string, Conversation>();
  private readonly reading = new Map<string, Promise<unknown>>();

  /** The items of a transcript. With `back` it reads one step further towards the start. */
  async page(path: string, back = false): Promise<ChatPage> {
    const conversation = await this.update(path, back);
    if (!conversation) return { items: [], more: false, version: '' };
    const { items, start, end } = conversation;
    return { items, more: start > 0, version: `${start}-${end}` };
  }

  async glance(key: string, path: string): Promise<Glance> {
    const last = (await this.update(path, false))?.items.findLast((item) => item.text || item.tool);
    return { key, tool: last?.from === 'tool' ? last.tool : '', text: last?.text.slice(0, 200) ?? '' };
  }

  /** The last words of Claude, for a report to the lead. */
  async lastWords(path: string): Promise<string> {
    const items = (await this.update(path, false))?.items ?? [];
    if (items.at(-1)?.tool === INTERRUPTED) return 'It was interrupted before it was done: a request was refused, or the user stopped it.';
    return items.findLast((item) => item.from === 'claude')?.text ?? '';
  }

  /** A picture as a data address. `id` is the one of its item. */
  async picture(path: string, id: string, index: number): Promise<string | null> {
    const position = Number.parseInt(id, 10);
    if (!Number.isSafeInteger(position) || position < 0) return null;
    const file = await open(path, 'r').catch(() => null);
    if (!file) return null;
    try {
      const chunks: Buffer[] = [];
      for (let at = position; ; ) {
        const buffer = Buffer.alloc(1024 * 1024);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, at);
        const part = buffer.subarray(0, bytesRead);
        const stop = part.indexOf(NEWLINE);
        chunks.push(stop < 0 ? part : part.subarray(0, stop));
        if (stop >= 0 || !bytesRead) break;
        at += bytesRead;
      }
      const line: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const picture = isRecord(line) ? picturesOf(line)[index] : undefined;
      return picture ? `data:${picture.type};base64,${picture.data}` : null;
    } catch {
      return null;
    } finally {
      await file.close();
    }
  }

  forget(path: string): void {
    this.known.delete(path);
  }

  /** One reading of a file at a time, so nothing is added twice. */
  private async update(path: string, back: boolean): Promise<Conversation | null> {
    const before = this.reading.get(path);
    const mine = (before ?? Promise.resolve()).then(() => this.read(path, back)).catch(() => this.known.get(path) ?? null);
    this.reading.set(path, mine);
    const conversation = await mine;
    if (this.reading.get(path) === mine) this.reading.delete(path);
    return conversation;
  }

  private async read(path: string, back: boolean): Promise<Conversation | null> {
    const { size } = await stat(path);
    let conversation = this.known.get(path);
    if (conversation && size < conversation.end) conversation = undefined;
    if (conversation && size === conversation.end && !back) return conversation;
    const file = await open(path, 'r');
    try {
      const chunk = async (from: number, to: number): Promise<{ start: number; end: number; items: ChatItem[] }> => {
        const buffer = Buffer.alloc(to - from);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, from);
        const items: ChatItem[] = [];
        // The first line is cut unless the chunk starts at the start of the file or of a line.
        let at = 0;
        let start = -1;
        for (let stop = buffer.indexOf(NEWLINE); stop >= 0 && stop < bytesRead; stop = buffer.indexOf(NEWLINE, at)) {
          if (at === 0 && from > 0 && from !== conversation?.end) start = from + stop + 1;
          else {
            if (start < 0) start = from + at;
            items.push(...itemsOf(buffer.toString('utf8', at, stop), from + at));
          }
          at = stop + 1;
        }
        return { start: start < 0 ? from + at : start, end: from + at, items };
      };
      if (!conversation) {
        const found = await chunk(Math.max(0, size - CHUNK), size);
        this.known.set(path, (conversation = found));
      } else {
        if (size > conversation.end) {
          const added = await chunk(conversation.end, size);
          conversation.end = added.end;
          if (added.items.length) conversation.items = [...conversation.items, ...added.items];
          const oldest = conversation.back ? undefined : conversation.items.at(-MAX_ITEMS);
          if (oldest && conversation.items.length > MAX_ITEMS) {
            // Cut where a line starts, so that reading back finds the dropped messages again.
            const cut = Number.parseInt(oldest.id, 10);
            conversation.items = conversation.items.filter((item) => Number.parseInt(item.id, 10) >= cut);
            conversation.start = cut;
          }
        }
        if (back) conversation.back = true;
        if (back && conversation.start > 0) {
          const { start, items } = conversation;
          const from = Math.max(0, start - CHUNK);
          const earlier = await chunk(from, start);
          // A single line that is longer than a chunk is skipped.
          conversation.start = earlier.start < start ? earlier.start : from;
          conversation.items = [...earlier.items, ...items];
        }
      }
      return conversation;
    } finally {
      await file.close();
    }
  }
}
