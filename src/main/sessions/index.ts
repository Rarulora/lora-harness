import { type FSWatcher, watch } from 'node:fs';
import { appendFile, open, readdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { Account } from '../../shared/types';
import { eachLimited, isDirectory } from '../util/fs';
import { JsonStore } from '../util/json-store';
import { type TranscriptSummary, readTranscript } from './transcript';

export interface IndexedSession {
  key: string;
  id: string;
  accountId: string;
  path: string;
  size: number;
  modifiedAt: number;
  /** Null for a file without any message, which is not listed. */
  summary: TranscriptSummary | null;
}

const TRANSCRIPT = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const RESCAN_MS = 60_000;
const WATCH_DEBOUNCE_MS = 400;
const CACHE_VERSION = 2;

export const sessionKey = (accountId: string, sessionId: string) => `${accountId}:${sessionId}`;

/** Keeps a list of every transcript of every account, re-reading only the files that changed. */
export class SessionIndex {
  private readonly sessions = new Map<string, IndexedSession>();
  private readonly watchers = new Map<string, FSWatcher>();
  private readonly changed = new Map<string, Account>();
  private readonly cache: JsonStore<{ version: number; sessions: IndexedSession[] }>;
  private timer: NodeJS.Timeout | null = null;
  private debounce: NodeJS.Timeout | null = null;
  private scanning: Promise<void> | null = null;
  ready = false;

  constructor(
    cachePath: string,
    private readonly accounts: () => Account[],
    private readonly onChange: () => void,
  ) {
    this.cache = new JsonStore(cachePath, { version: CACHE_VERSION, sessions: [] as IndexedSession[] });
    const { version, sessions } = this.cache.get();
    if (version === CACHE_VERSION) for (const session of sessions) this.sessions.set(session.key, session);
  }

  start(): void {
    void this.scan();
    this.timer = setInterval(() => void this.scan(), RESCAN_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.debounce) clearTimeout(this.debounce);
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
  }

  list(): IndexedSession[] {
    return [...this.sessions.values()].filter((session) => session.summary !== null);
  }

  get(key: string): IndexedSession | undefined {
    return this.sessions.get(key);
  }

  remove(key: string): void {
    this.sessions.delete(key);
    this.save();
    this.onChange();
  }

  /** Looks at every account again. Calls during a scan share it. */
  scan(): Promise<void> {
    this.scanning ??= this.scanAll().finally(() => (this.scanning = null));
    return this.scanning;
  }

  private async scanAll(): Promise<void> {
    const accounts = this.accounts();
    const present = new Set<string>();
    let dirty = false;
    for (const account of accounts) {
      await this.watch(account);
      const root = join(account.configDir, 'projects');
      const folders = await readdir(root).catch(() => [] as string[]);
      const files: string[] = [];
      await eachLimited(folders, 16, async (folder) => {
        for (const name of await readdir(join(root, folder)).catch(() => [] as string[])) {
          if (TRANSCRIPT.test(name)) files.push(join(root, folder, name));
        }
      });
      await eachLimited(files, 16, async (path) => {
        present.add(sessionKey(account.id, basename(path, '.jsonl')));
        if (await this.update(account, path)) dirty = true;
      });
      if (dirty) this.onChange();
    }
    for (const key of [...this.sessions.keys()]) {
      if (!present.has(key)) {
        this.sessions.delete(key);
        dirty = true;
      }
    }
    const first = !this.ready;
    this.ready = true;
    if (dirty) this.save();
    if (dirty || first) this.onChange();
  }

  private save(): void {
    this.cache.set({ version: CACHE_VERSION, sessions: [...this.sessions.values()] });
  }

  private async update(account: Account, path: string): Promise<boolean> {
    const id = TRANSCRIPT.exec(basename(path))?.[1];
    if (!id) return false;
    const key = sessionKey(account.id, id);
    const info = await stat(path).catch(() => null);
    if (!info) return this.sessions.delete(key);
    const known = this.sessions.get(key);
    if (known && known.path === path && known.size === info.size && known.modifiedAt === info.mtimeMs) return false;
    const summary = await readTranscript(path, info.size, info.mtimeMs, basename(dirname(path))).catch(() => null);
    this.sessions.set(key, { key, id, accountId: account.id, path, size: info.size, modifiedAt: info.mtimeMs, summary });
    return true;
  }

  private async watch(account: Account): Promise<void> {
    const root = join(account.configDir, 'projects');
    if (this.watchers.has(root) || !(await isDirectory(root))) return;
    try {
      const watcher = watch(root, { recursive: true }, (_event, name) => {
        if (!name || !TRANSCRIPT.test(basename(name))) return;
        this.changed.set(join(root, name), account);
        this.debounce ??= setTimeout(() => void this.flushChanged(), WATCH_DEBOUNCE_MS);
      });
      watcher.on('error', () => {
        watcher.close();
        this.watchers.delete(root);
      });
      this.watchers.set(root, watcher);
    } catch {
      // The periodic scan still picks up changes.
    }
  }

  private async flushChanged(): Promise<void> {
    this.debounce = null;
    const changed = [...this.changed];
    this.changed.clear();
    let dirty = false;
    for (const [path, account] of changed) {
      // Only direct children of a project folder are sessions; subagent transcripts are deeper.
      if (dirname(dirname(path)) !== join(account.configDir, 'projects')) continue;
      if (this.accounts().some(({ id }) => id === account.id) && (await this.update(account, path))) dirty = true;
    }
    if (dirty) this.onChange();
  }
}

/** Records a name the way Claude Code's own /rename does, so its resume list shows it too. */
export async function appendCustomTitle(path: string, sessionId: string, title: string): Promise<void> {
  const file = await open(path, 'r');
  let endsWithNewline = true;
  try {
    const { size } = await file.stat();
    if (size > 0) {
      const last = Buffer.alloc(1);
      await file.read(last, 0, 1, size - 1);
      endsWithNewline = last[0] === 0x0a;
    }
  } finally {
    await file.close();
  }
  const line = JSON.stringify({ type: 'custom-title', customTitle: title, sessionId });
  await appendFile(path, `${endsWithNewline ? '' : '\n'}${line}\n`);
}
