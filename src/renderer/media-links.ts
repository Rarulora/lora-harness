import type { IBufferLine, IBufferRange, ILink, ILinkProvider, Terminal } from '@xterm/xterm';
import { type MediaRef, findMentions } from '../shared/media';
import { mediaDialog } from './dialogs';
import { hidePreview, showPreview } from './media-preview';

/** Text of the terminal and the cell each of its characters is in. A space put between two rows has none. */
interface Text {
  text: string;
  cells: ({ x: number; y: number } | null)[];
}

const REMEMBER_MS = 3_000;
/** Claude Code leaves some columns free at the right edge when it wraps its text. */
const MARGIN = 6;
const MAX_ROWS = 4;

/** Links the names of pictures and videos in a terminal: pointing at one shows it, a click opens it. */
export class MediaLinks implements ILinkProvider {
  private request = 0;
  private readonly answers = new Map<string, { at: number; ref: Promise<MediaRef | null> }>();

  constructor(
    private readonly tabId: string,
    private readonly terminal: Terminal,
  ) {}

  /** The terminal takes an answer for the row the pointer is on now, so one that comes too late is dropped. */
  provideLinks(row: number, callback: (links: ILink[] | undefined) => void): void {
    const request = ++this.request;
    const answer = (links?: ILink[]) => {
      if (request === this.request) callback(links);
    };
    void this.linksOn(row - 1).then(answer, () => answer());
  }

  /** For a link that a program wrote itself, with the file as its address. */
  async open(address: string): Promise<void> {
    const ref = await this.find([address]);
    if (ref) void mediaDialog(ref);
  }

  async hover(event: MouseEvent, address: string): Promise<void> {
    const ref = await this.find([address]);
    if (ref) showPreview(ref, event.clientX, event.clientY);
  }

  private async linksOn(y: number): Promise<ILink[]> {
    const links: ILink[] = [];
    const seen = new Set<string>();
    for (const { text, cells } of this.readings(y)) {
      for (const { end, candidates } of findMentions(text)) {
        const last = cells[end - 1];
        const first = cells[candidates[0]!.start];
        if (!last || last.y < y || (first && first.y > y)) continue;
        // Another reading of the row ends the same name in the same cell.
        const place = `${last.x},${last.y}`;
        if (seen.has(place)) continue;
        const ref = await this.find(candidates.map((candidate) => candidate.text));
        const start = ref && cells[candidates[ref.candidate]!.start];
        if (!ref || !start) continue;
        seen.add(place);
        links.push(this.link(ref, { start: { x: start.x + 1, y: start.y + 1 }, end: { x: last.x + 1, y: last.y + 1 } }));
      }
    }
    return links;
  }

  private link(ref: MediaRef, range: IBufferRange): ILink {
    return {
      range,
      text: ref.name,
      activate: () => void mediaDialog(ref),
      hover: (event) => showPreview(ref, event.clientX, event.clientY),
      leave: hidePreview,
    };
  }

  private find(candidates: string[]): Promise<MediaRef | null> {
    const key = candidates.join('\n');
    const now = Date.now();
    const known = this.answers.get(key);
    if (known && now - known.at < REMEMBER_MS) return known.ref;
    for (const [old, { at }] of this.answers) if (now - at >= REMEMBER_MS) this.answers.delete(old);
    const ref = window.lora.findMedia(this.tabId, candidates);
    this.answers.set(key, { at: now, ref });
    return ref;
  }

  /**
   * The ways to read a row: joined with the rows it was probably wrapped from or into, and alone. Claude Code wraps its
   * text itself, so the terminal does not know which rows belong together.
   */
  private readings(y: number): Text[] {
    const buffer = this.terminal.buffer.active;
    const rows = new Map<number, Text | null>();
    const read = (at: number): Text | null => {
      if (!rows.has(at)) {
        const line = buffer.getLine(at);
        rows.set(at, line ? readRow(line, at) : null);
      }
      return rows.get(at)!;
    };
    const alone = read(y);
    if (!alone) return [];
    let from = y;
    let to = y;
    while (y - from < MAX_ROWS && this.glue(read(from - 1), read(from), from) !== null) from--;
    while (to - y < MAX_ROWS && this.glue(read(to), read(to + 1), to + 1) !== null) to++;
    if (from === to) return [alone];

    const joined: Text = { text: '', cells: [] };
    for (let at = from; at <= to; at++) {
      const row = read(at)!;
      const glue = at === from ? '' : this.glue(read(at - 1), row, at)!;
      const indent = at === from || buffer.getLine(at)!.isWrapped ? 0 : row.text.length - row.text.trimStart().length;
      joined.text += glue + row.text.slice(indent);
      if (glue) joined.cells.push(null);
      joined.cells.push(...row.cells.slice(indent));
    }
    return [joined, alone];
  }

  /** What stood between two rows before the text was wrapped, or null when they are separate lines. */
  private glue(above: Text | null, below: Text | null, y: number): '' | ' ' | null {
    if (!above?.text || !below?.text) return null;
    if (this.terminal.buffer.active.getLine(y)!.isWrapped) return '';
    const width = this.terminal.cols - MARGIN;
    const end = above.cells.at(-1)!.x + 1;
    if (end >= width) return '';
    const word = /\S+/.exec(below.text)![0];
    return end + 1 + word.length > width ? ' ' : null;
  }
}

function readRow(line: IBufferLine, y: number): Text {
  let text = '';
  const cells: Text['cells'] = [];
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x);
    if (!cell || cell.getWidth() === 0) continue;
    const chars = cell.getChars() || ' ';
    text += chars;
    for (let index = 0; index < chars.length; index++) cells.push({ x, y });
  }
  const end = text.trimEnd().length;
  return { text: text.slice(0, end), cells: cells.slice(0, end) };
}
