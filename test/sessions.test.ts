import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendCustomTitle } from '../src/main/sessions/index';
import { parseLiveSession } from '../src/main/sessions/live';
import { SessionMetaStore } from '../src/main/sessions/meta';
import { findSnippet, searchableText } from '../src/main/sessions/search-text';
import { StatusTracker, statusFromHook } from '../src/main/sessions/status';
import { projectFolderName, readTranscript } from '../src/main/sessions/transcript';

const ID = '00000000-0000-4000-8000-000000000001';
const CWD = 'D:\\code\\shop';
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'lora-sessions-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const user = (content: unknown, extra = {}) => ({
  type: 'user',
  message: { role: 'user', content },
  cwd: CWD,
  gitBranch: 'main',
  timestamp: '2030-01-01T10:00:00.000Z',
  ...extra,
});
const assistant = (text: string, extra = {}) => ({
  type: 'assistant',
  message: { role: 'assistant', content: [{ type: 'text', text }] },
  cwd: CWD,
  gitBranch: 'fix/cart',
  timestamp: '2030-01-01T10:05:00.000Z',
  ...extra,
});

async function read(lines: object[]) {
  const path = join(directory, `${ID}.jsonl`);
  const text = lines.map((line) => JSON.stringify(line)).join('\n');
  await writeFile(path, `${text}\n`);
  return { path, summary: await readTranscript(path, Buffer.byteLength(text) + 1, 42, projectFolderName(CWD)) };
}

describe('readTranscript', () => {
  it('reads folder, branch, names and the last activity', async () => {
    const { summary } = await read([
      user('<command-name>/clear</command-name>'),
      user('Fix   the cart\ntotal'),
      { type: 'ai-title', aiTitle: 'Cart total' },
      assistant('Done.'),
      { type: 'custom-title', customTitle: 'Cart' },
    ]);
    expect(summary).toEqual({
      cwd: CWD,
      branch: 'fix/cart',
      customTitle: 'Cart',
      autoTitle: 'Cart total',
      firstPrompt: 'Fix the cart total',
      lastActivity: Date.parse('2030-01-01T10:05:00.000Z'),
      codeMode: false,
    });
  });

  it('tells Code Mode sessions apart by the last mark in the file', async () => {
    const mark = (replMode: boolean) => ({ type: 'repl-mode', replMode, sessionId: ID });
    expect((await read([mark(true), user('hi')])).summary?.codeMode).toBe(true);
    expect((await read([mark(false), user('hi')])).summary?.codeMode).toBe(false);
    expect((await read([mark(true), user('hi'), mark(false)])).summary?.codeMode).toBe(false);
    expect((await read([mark(true), user('x'.repeat(600_000)), assistant('y')])).summary?.codeMode).toBe(true);
  });

  it('prefers the folder the project was started in over later changes of directory', async () => {
    const { summary } = await read([user('a', { cwd: `${CWD}\\src` }), user('b')]);
    expect(summary?.cwd).toBe(CWD);
  });

  it('finds the end of a transcript with very large lines', async () => {
    const { summary } = await read([user('start'), user('x'.repeat(600_000)), assistant('y'.repeat(600_000)), { type: 'ai-title', aiTitle: 'Big' }]);
    expect(summary).toMatchObject({ autoTitle: 'Big', firstPrompt: 'start', branch: 'fix/cart' });
  });

  it('skips files without a conversation', async () => {
    expect((await read([{ type: 'mode', mode: 'normal' }])).summary).toBeNull();
  });
});

describe('names', () => {
  it('appends a name on its own line', async () => {
    const { path } = await read([user('hi')]);
    await appendFile(path, '{"type":"mode"}');
    await appendCustomTitle(path, ID, 'New "name"');
    const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
    expect(JSON.parse(lines.at(-1)!)).toEqual({ type: 'custom-title', customTitle: 'New "name"', sessionId: ID });
    expect(lines.at(-2)).toBe('{"type":"mode"}');
  });

  it('lets the newest rename win, wherever it was made', () => {
    const meta = new SessionMetaStore(join(directory, 'meta.json'));
    const summary = { cwd: CWD, branch: null, customTitle: 'Old', autoTitle: 'Auto', firstPrompt: 'Prompt', lastActivity: 0, codeMode: false };
    expect(meta.titleOf('k', { ...summary, customTitle: null })).toBe('Auto');
    meta.patch('k', { title: 'Here', titleBefore: 'Old' });
    expect(meta.titleOf('k', summary)).toBe('Here');
    expect(meta.titleOf('k', { ...summary, customTitle: 'In Claude Code' })).toBe('In Claude Code');
  });
});

describe('status', () => {
  it('maps hook events', () => {
    expect(statusFromHook({ hook_event_name: 'UserPromptSubmit' })).toBe('running');
    expect(statusFromHook({ hook_event_name: 'PermissionRequest' })).toBe('waiting');
    expect(statusFromHook({ hook_event_name: 'Notification', notification_type: 'permission_prompt' })).toBe('waiting');
    expect(statusFromHook({ hook_event_name: 'Notification', notification_type: 'idle_prompt' })).toBeNull();
    expect(statusFromHook({ hook_event_name: 'Stop' })).toBe('done');
  });

  it('believes whichever source spoke last', () => {
    const tracker = new StatusTracker();
    const live = (status: string, at: number) => parseLiveSession({ pid: 1, sessionId: ID, status, statusUpdatedAt: at })!;
    tracker.record(ID, 'waiting', 100);
    expect(tracker.resolve(ID, live('busy', 50))).toBe('waiting');
    expect(tracker.resolve(ID, live('busy', 150))).toBe('running');
    expect(tracker.resolve('other', undefined)).toBe('done');
  });
});

describe('search', () => {
  it('keeps what people and Claude wrote and drops the rest', () => {
    expect(searchableText(JSON.stringify(user('Where is\nthe bug?')))).toBe('Where is the bug?');
    expect(searchableText(JSON.stringify(assistant('In cart.ts')))).toBe('In cart.ts');
    expect(searchableText(JSON.stringify(user([{ type: 'tool_result', content: 'secret output' }])))).toBeNull();
    expect(searchableText(JSON.stringify({ type: 'ai-title', aiTitle: 'x' }))).toBeNull();
    expect(searchableText(JSON.stringify(assistant('side', { isSidechain: true })))).toBeNull();
  });

  it('finds all words regardless of case and Turkish letters', () => {
    expect(findSnippet('first line\nIŞIK sistemi İstanbul', 'ışık istanbul')).toContain('IŞIK');
    expect(findSnippet('first line', 'first missing')).toBeNull();
  });
});
