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

/** The part of the newest message that contains every word of the query, or null. */
export function findSnippet(messages: string, query: string): string | null {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const folded = fold(messages);
  if (!words.every((word) => folded.includes(word))) return null;

  const lines = messages.split('\n');
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = fold(lines[index]!);
    if (!words.every((word) => line.includes(word))) continue;
    const start = Math.max(0, line.indexOf(words[0]!) - SNIPPET_BEFORE);
    const end = start + SNIPPET_LENGTH;
    return `${start > 0 ? '…' : ''}${lines[index]!.slice(start, end).trim()}${end < line.length ? '…' : ''}`;
  }
  return null;
}
