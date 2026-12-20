import { fold } from '../../shared/text';
import { isRecord } from '../util/fs';
import { promptText } from './transcript';

const MAX_MESSAGE = 20_000;
const SNIPPET_BEFORE = 40;
const SNIPPET_LENGTH = 160;

/**
 * The searchable text of one transcript line: what the user typed or Claude answered. Tool calls, tool
 * results and bookkeeping lines are left out. Returns one line of text, or null.
 */
export function searchableText(raw: string): string | null {
  // Cheap checks first: most of a transcript is bookkeeping that never needs parsing.
  if (raw.startsWith('{"type":"') && !raw.startsWith('{"type":"user"') && !raw.startsWith('{"type":"assistant"')) return null;
  const isAssistant = raw.includes('"type":"assistant"');
  if (!isAssistant && !raw.includes('"type":"user"')) return null;
  if (isAssistant && !raw.includes('"type":"text"')) return null;

  let line: unknown;
  try {
    line = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(line) || line.isSidechain === true) return null;
  let text = promptText(line);
  if (line.type === 'assistant' && isRecord(line.message) && Array.isArray(line.message.content)) {
    text = line.message.content.map((part) => (isRecord(part) && part.type === 'text' ? String(part.text) : '')).join(' ');
  }
  const clean = text?.replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE);
  return clean || null;
}

/** A piece of a text, and whether its line goes on before and after it. */
export interface Match {
  start: number;
  end: number;
  before: boolean;
  after: boolean;
}

/**
 * Finds the newest line that contains every word. `folded` is the output of fold(), which never changes the
 * length of a text, so the positions are the same in the original.
 */
export function locate(folded: string, words: string[]): Match | null {
  const [first] = words;
  if (!first || !words.every((word) => folded.includes(word))) return null;
  for (let from = folded.length; from >= 0; ) {
    const at = folded.lastIndexOf(first, from);
    if (at < 0) return null;
    const lineStart = folded.lastIndexOf('\n', at) + 1;
    const next = folded.indexOf('\n', at);
    const lineEnd = next < 0 ? folded.length : next;
    const line = folded.slice(lineStart, lineEnd);
    if (words.every((word) => line.includes(word))) {
      const start = lineStart + Math.max(0, line.indexOf(first) - SNIPPET_BEFORE);
      const end = Math.min(lineEnd, start + SNIPPET_LENGTH);
      return { start, end, before: start > lineStart, after: end < lineEnd };
    }
    from = lineStart - 2;
  }
  return null;
}

export const queryWords = (query: string): string[] => fold(query).split(/\s+/).filter(Boolean);

export const snippetAt = (messages: string, { start, end, before, after }: Match): string =>
  `${before ? '…' : ''}${messages.slice(start, end).trim()}${after ? '…' : ''}`;

/** The part of the newest message that contains every word of the query, or null. */
export function findSnippet(messages: string, query: string): string | null {
  const match = locate(fold(messages), queryWords(query));
  return match && snippetAt(messages, match);
}
