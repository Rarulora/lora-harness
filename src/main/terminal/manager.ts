import { type IPty, spawn } from 'node-pty';
import type { TabKind } from '../../shared/types';
import type { Command } from './claude-cli';

export interface Tab {
  id: string;
  accountId: string;
  kind: TabKind;
  /** Null for a sign-in tab. It changes when the user runs /clear. */
  sessionId: string | null;
  cwd: string;
  openedAt: number;
  codeMode: boolean;
}

export interface StartOptions {
  command: Command;
  env: Record<string, string>;
  cols: number;
  rows: number;
}

export interface TerminalEvents {
  onData(tabId: string, data: string): void;
  onExit(tab: Tab, exitCode: number): void;
}

const FLUSH_MS = 8;
const size = (value: number, fallback: number) => (Number.isInteger(value) && value > 1 && value < 1000 ? value : fallback);

/** Owns the pseudo terminals. One tab is one Claude Code process. */
export class TerminalManager {
  private readonly open = new Map<string, { tab: Tab; pty: IPty }>();

  constructor(private readonly events: TerminalEvents) {}

  start(tab: Tab, { command, env, cols, rows }: StartOptions): void {
    const pty = spawn(command.file, command.args, {
      name: 'xterm-256color',
      cwd: tab.cwd,
      env,
      cols: size(cols, 120),
      rows: size(rows, 30),
    });
    this.open.set(tab.id, { tab, pty });

    let pending = '';
    let timer: NodeJS.Timeout | null = null;
    const flush = () => {
      timer = null;
      const data = pending;
      pending = '';
      if (data) this.events.onData(tab.id, data);
    };
    pty.onData((data) => {
      pending += data;
      timer ??= setTimeout(flush, FLUSH_MS);
    });
    pty.onExit(({ exitCode }) => {
      if (timer) clearTimeout(timer);
      flush();
      if (this.open.delete(tab.id)) this.events.onExit(tab, exitCode);
    });
  }

  list(): Tab[] {
    return [...this.open.values()].map(({ tab }) => tab);
  }

  get(tabId: string): Tab | undefined {
    return this.open.get(tabId)?.tab;
  }

  write(tabId: string, data: string): void {
    this.open.get(tabId)?.pty.write(data);
  }

  resize(tabId: string, cols: number, rows: number): void {
    const entry = this.open.get(tabId);
    if (!entry) return;
    try {
      entry.pty.resize(size(cols, 120), size(rows, 30));
    } catch {
      // The process ended between the request and now.
    }
  }

  close(tabId: string): void {
    const entry = this.open.get(tabId);
    if (!entry) return;
    this.open.delete(tabId);
    this.events.onExit(entry.tab, 0);
    try {
      entry.pty.kill();
    } catch {
      // Already gone.
    }
  }

  closeAll(): void {
    for (const id of [...this.open.keys()]) this.close(id);
  }
}
