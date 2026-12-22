import { type FileHandle, open } from 'node:fs/promises';
import { isRecord } from '../util/fs';

/** What the list needs to know about one transcript file. */
export interface TranscriptSummary {
  cwd: string;
  branch: string | null;
  customTitle: string | null;
  autoTitle: string | null;
  firstPrompt: string | null;
  lastActivity: number;
  codeMode: boolean;
}

type Line = Record<string, unknown>;

const FIRST_CHUNK = 256 * 1024;
const MAX_CHUNK = 4 * 1024 * 1024;
/** How far before the known end reading starts again, for a line that was only half written then. */
const OVERLAP = 64 * 1024;
const MAX_PROMPT = 160;

function parseLines(text: string): Line[] {
  const lines: Line[] = [];
  for (const raw of text.split('\n')) {
    if (!raw) continue;
    try {
      const json: unknown = JSON.parse(raw);
      if (isRecord(json)) lines.push(json);
    } catch {
      // A line cut by the edge of the chunk, or still being written.
    }
  }
  return lines;
}

async function readChunk(file: FileHandle, position: number, length: number): Promise<string> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  return buffer.toString('utf8', 0, bytesRead);
}

/** Claude Code puts tags around text that was pasted into the prompt. */
export const withoutPasteTags = (text: string): string => text.replace(/<pasted_content id="[^"]*">\n?([\s\S]*?)\n?<\/pasted_content(?: id="[^"]*")?>/g, '$1');

/** The words a person typed, or null for tool results and text that Claude Code wrote itself. */
export function promptText(line: Line): string | null {
  if (line.type !== 'user' || line.isMeta === true || line.isSidechain === true || !isRecord(line.message)) return null;
  const { content } = line.message;
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((part) => (isRecord(part) && part.type === 'text' ? String(part.text) : '')).join(' ')
        : '';
  const clean = withoutPasteTags(text).trim();
  return !clean || clean.startsWith('<') || clean.startsWith('Caveat:') ? null : clean;
}

const isMessage = (line: Line) => line.type === 'user' || line.type === 'assistant';
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** Claude Code names a project folder after the working directory, with everything but letters and digits replaced. */
export const projectFolderName = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-');

function pickCwd(lines: Line[], projectFolder: string): string | null {
  const all = lines.map((line) => text(line.cwd)).filter((cwd): cwd is string => cwd !== null);
  return all.find((cwd) => projectFolderName(cwd) === projectFolder) ?? all[0] ?? null;
}

/** The newest value in `lines`, or null. */
function findLast(lines: Line[], read: (line: Line) => string | null): string | null {
  for (let index = lines.length - 1; index >= 0; index--) {
    const value = read(lines[index]!);
    if (value) return value;
  }
  return null;
}

const timeOf = (line: Line) => (isMessage(line) ? text(line.timestamp) : null);
const branchOf = (line: Line) => text(line.gitBranch);
const customTitleOf = (line: Line) => (line.type === 'custom-title' ? text(line.customTitle) : null);
const aiTitleOf = (line: Line) => (line.type === 'ai-title' ? text(line.aiTitle) : null);
const summaryOf = (line: Line) => (line.type === 'summary' ? text(line.summary) : null);
// Claude Code repeats this line through the file. Without it the session uses the ordinary tools.
const codeModeOf = (line: Line) => (line.type === 'repl-mode' ? String(line.replMode) : null);

function firstPromptOf(lines: Line[]): string | null {
  for (const line of lines) {
    const prompt = promptText(line);
    if (prompt) return prompt.replace(/\s+/g, ' ').slice(0, MAX_PROMPT);
  }
  return null;
}

export function summarize(head: Line[], tail: Line[], projectFolder: string, fallbackTime: number): TranscriptSummary | null {
  if (!head.some(isMessage) && !tail.some(isMessage)) return null;
  const cwd = pickCwd(head, projectFolder) ?? pickCwd(tail, projectFolder);
  if (!cwd) return null;

  const last = (read: (line: Line) => string | null) => findLast(tail, read) ?? findLast(head, read);
  const time = Date.parse(last(timeOf) ?? '');
  const branch = last(branchOf);
  return {
    cwd,
    branch: branch === 'HEAD' ? null : branch,
    customTitle: last(customTitleOf),
    autoTitle: last(aiTitleOf) ?? last(summaryOf),
    firstPrompt: firstPromptOf(head) ?? firstPromptOf(tail),
    lastActivity: Number.isNaN(time) ? fallbackTime : time,
    codeMode: last(codeModeOf) === 'true',
  };
}

/** The summary after `added` was written to the end of the file. */
export function extend(known: TranscriptSummary, added: Line[]): TranscriptSummary {
  const time = Date.parse(findLast(added, timeOf) ?? '');
  const branch = findLast(added, branchOf);
  const codeMode = findLast(added, codeModeOf);
  return {
    cwd: known.cwd,
    branch: branch === null ? known.branch : branch === 'HEAD' ? null : branch,
    customTitle: findLast(added, customTitleOf) ?? known.customTitle,
    autoTitle: findLast(added, aiTitleOf) ?? known.autoTitle,
    firstPrompt: known.firstPrompt ?? firstPromptOf(added),
    lastActivity: Number.isNaN(time) ? known.lastActivity : time,
    codeMode: codeMode === null ? known.codeMode : codeMode === 'true',
  };
}

/**
 * Reads only the start and the end of a transcript, because transcripts can be hundreds of megabytes.
 * Claude Code repeats titles near the end of the file. A session that is being worked in changes several times
 * a second, so of a file that has only grown since `known` just the new lines are read.
 */
export async function readTranscript(
  path: string,
  size: number,
  modifiedAt: number,
  projectFolder: string,
  known?: { size: number; summary: TranscriptSummary | null },
): Promise<TranscriptSummary | null> {
  const file = await open(path, 'r');
  try {
    if (known?.summary && size > known.size && size - known.size <= MAX_CHUNK) {
      const start = Math.max(0, known.size - OVERLAP);
      const added = parseLines(await readChunk(file, start, size - start));
      // A title from an old version of Claude Code counts only when no newer kind of title is anywhere in the file.
      if (!added.some(summaryOf)) return extend(known.summary, added);
    }
    let head: Line[] = [];
    for (let length = FIRST_CHUNK; ; length *= 4) {
      head = parseLines(await readChunk(file, 0, Math.min(length, size)));
      if (length >= size || length >= MAX_CHUNK || head.some((line) => promptText(line))) break;
    }
    let tail: Line[] = [];
    for (let length = FIRST_CHUNK; size > FIRST_CHUNK; length *= 4) {
      const start = Math.max(0, size - length);
      tail = parseLines(await readChunk(file, start, size - start));
      if (start === 0 || length >= MAX_CHUNK || tail.some(isMessage)) break;
    }
    return summarize(head, tail, projectFolder, modifiedAt);
  } finally {
    await file.close();
  }
}