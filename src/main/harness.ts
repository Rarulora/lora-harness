import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { release } from 'node:os';
import { basename, join } from 'node:path';
import type {
  Account,
  AppState,
  ContextUsage,
  OpenTabRequest,
  OpenTabResult,
  SearchHit,
  SessionStatus,
  SessionView,
  Settings,
} from '../shared/types';
import { updatedFrom } from '../shared/whats-new';
import { ClaudeConfigReader, configFilePath } from './accounts/config-file';
import { discoverAccounts } from './accounts/discovery';
import { AccountService } from './accounts/service';
import { parseContextUsage } from './hooks/context-usage';
import { HookServer } from './hooks/server';
import { type UserStatusLine, buildSessionSettings } from './hooks/session-settings';
import { readUserStatusLine, runUserStatusLine } from './hooks/user-statusline';
import { LimitsService } from './limits/service';
import { runUsageCommand } from './limits/usage-command';
import { SessionIndex, appendCustomTitle, sessionKey } from './sessions/index';
import { type LiveSession, readLiveSessions } from './sessions/live';
import { SessionMetaStore } from './sessions/meta';
import { SessionSearch } from './sessions/search';
import { StatusTracker, statusFromHook } from './sessions/status';
import { claudeEnv, commandFor, findClaude, launchArgs } from './terminal/claude-cli';
import { type Tab, TerminalManager } from './terminal/manager';
import { isDirectory, isFile } from './util/fs';
import { type UpdateFeed, Updates } from './updates';
import { JsonStore } from './util/json-store';

const LIVE_POLL_MS = 1_500;
const PUBLISH_DELAY_MS = 120;
/** A request that is answered automatically is over before this, so it never reaches the user. */
const ATTENTION_DELAY_MS = 900;

export const defaultSettings: Settings = {
  language: 'en',
  remoteControl: true,
  codeMode: false,
  notifications: true,
  fontSize: 14,
  updateChecks: true,
  claudePath: '',
};

export interface HarnessPaths {
  userData: string;
  home: string;
  documents: string;
  searchWorker: string;
}

/** What the harness needs from the window around it. */
export interface HarnessUi {
  version: string;
  publish(state: AppState): void;
  tabData(tabId: string, data: string): void;
  tabExit(tabId: string, exitCode: number): void;
  isFocused(): boolean;
  notify(session: SessionView, account: Account, status: SessionStatus): void;
  trash(path: string): Promise<void>;
  /** A session that was to start in Code Mode runs without it. */
  codeModeMissing(): void;
}

interface TabContext {
  userStatusLine: UserStatusLine | null;
  env: Record<string, string>;
}

/** Connects the modules: accounts, limits, sessions, hooks and terminals. */
export class Harness {
  readonly accounts: AccountService;
  readonly updates: Updates;
  private readonly news: JsonStore<{ seenVersion: string }>;
  private updatedFrom: string | null;
  private readonly settings: JsonStore<Settings>;
  private readonly configs = new ClaudeConfigReader();
  private readonly limits: LimitsService;
  private readonly index: SessionIndex;
  private readonly meta: SessionMetaStore;
  private readonly search: SessionSearch;
  private readonly statuses = new StatusTracker();
  private readonly hooks: HookServer;
  private readonly terminals: TerminalManager;
  private readonly runDirectory: string;

  private readonly contexts = new Map<string, TabContext>();
  /** How full the context window is, by tab. */
  private readonly contextUsage = new Map<string, ContextUsage>();
  private live = new Map<string, Map<string, LiveSession>>();
  private liveFingerprint = '';
  private liveTimer: NodeJS.Timeout | null = null;
  private publishTimer: NodeJS.Timeout | null = null;
  private claude: string | null = null;
  private logins = new Map<string, { signedIn: boolean; email: string | null }>();
  private visibleTabs = new Set<string>();
  private readonly unread = new Set<string>();
  private readonly lastStatus = new Map<string, SessionStatus>();
  private readonly attentionTimers = new Map<string, NodeJS.Timeout>();
  private searchFingerprint = '';

  constructor(
    private readonly paths: HarnessPaths,
    private readonly ui: HarnessUi,
    updateFeed: UpdateFeed | null,
  ) {
    const file = (name: string) => join(paths.userData, name);
    this.runDirectory = file('run');
    this.settings = new JsonStore<Settings>(file('settings.json'), defaultSettings);
    this.accounts = new AccountService(file('accounts.json'), join(paths.home, '.lora-harness', 'accounts'), paths.home);
    this.news = new JsonStore(file('news.json'), { seenVersion: '' });
    this.updatedFrom = updatedFrom(this.news.get().seenVersion, !this.accounts.needsDiscovery, ui.version);
    if (!this.updatedFrom) this.markNewsSeen();
    this.updates = new Updates(updateFeed, () => this.settings.get().updateChecks, () => this.changed());
    this.meta = new SessionMetaStore(file('sessions.json'));
    this.index = new SessionIndex(file('session-index.json'), () => this.accounts.list(), () => this.changed());
    this.search = new SessionSearch(paths.searchWorker, file('search'));
    this.limits = new LimitsService({
      accounts: () => this.accounts.list(),
      readConfig: (account) => this.configs.read(account),
      runUsage: async (account) => {
        const claude = this.claude ?? (await this.locateClaude());
        return claude ? runUsageCommand(claude, account, paths.userData) : null;
      },
      onChange: () => this.changed(),
    });
    this.hooks = new HookServer({
      onHook: (tabId, event) => this.onHook(tabId, event),
      onStatusline: (tabId, payload, raw) => this.onStatusline(tabId, payload, raw),
    });
    this.terminals = new TerminalManager({
      onData: (tabId, data) => ui.tabData(tabId, data),
      onExit: (tab, exitCode) => this.onTabExit(tab, exitCode),
    });
  }

  async start(): Promise<void> {
    await rm(this.runDirectory, { recursive: true, force: true });
    await mkdir(this.runDirectory, { recursive: true });
    await this.hooks.start();
    await this.locateClaude();
    if (this.accounts.needsDiscovery) await this.discover();
    this.index.start();
    this.limits.start();
    this.updates.start();
    await this.pollLive();
    this.liveTimer = setInterval(() => void this.pollLive(), LIVE_POLL_MS);
  }

  stop(): void {
    if (this.liveTimer) clearInterval(this.liveTimer);
    if (this.publishTimer) clearTimeout(this.publishTimer);
    for (const timer of this.attentionTimers.values()) clearTimeout(timer);
    this.limits.stop();
    this.updates.stop();
    this.index.stop();
    this.terminals.closeAll();
    this.hooks.stop();
    this.search.stop();
  }

  // ---- state ----

  getSettings(): Settings {
    return this.settings.get();
  }

  async updateSettings(patch: Partial<Settings>): Promise<void> {
    const known = Object.fromEntries(
      Object.entries(patch).filter(([name, value]) => typeof value === typeof defaultSettings[name as keyof Settings]),
    );
    this.settings.set(known);
    await this.locateClaude();
    this.changed();
  }

  getState(): AppState {
    return {
      accounts: this.accounts.list().map((account) => ({
        ...account,
        signedIn: this.logins.get(account.id)?.signedIn ?? false,
        email: this.logins.get(account.id)?.email ?? null,
        limits: this.limits.get(account.id),
      })),
      sessions: this.sessionViews(),
      settings: this.settings.get(),
      claudeFound: this.claude !== null,
      indexing: !this.index.ready,
      version: this.ui.version,
      windowsBuild: Number(release().split('.')[2]) || 0,
      update: this.updates.view,
      updatedFrom: this.updatedFrom,
    };
  }

  /** The news of this version is on the screen, so it does not open again. */
  markNewsSeen(): void {
    this.updatedFrom = null;
    if (this.news.get().seenVersion !== this.ui.version) this.news.set({ seenVersion: this.ui.version });
  }

  runningTabs(): number {
    return this.sessionViews().filter((session) => session.tabId && session.status === 'running').length;
  }

  private changed(): void {
    this.publishTimer ??= setTimeout(() => {
      this.publishTimer = null;
      this.checkCodeMode();
      const state = this.getState();
      this.trackAttention(state.sessions);
      this.updateSearchFiles();
      this.ui.publish(state);
    }, PUBLISH_DELAY_MS);
  }

  private sessionViews(): SessionView[] {
    const tabs = new Map<string, Tab>();
    for (const tab of this.terminals.list()) {
      if (tab.sessionId) tabs.set(sessionKey(tab.accountId, tab.sessionId), tab);
    }
    const view = (key: string, id: string, accountId: string): SessionView => {
      const summary = this.index.get(key)?.summary ?? null;
      const tab = tabs.get(key) ?? null;
      const live = this.live.get(accountId)?.get(id);
      const meta = this.meta.get(key);
      return {
        key,
        id,
        accountId,
        title: this.meta.titleOf(key, summary),
        cwd: summary?.cwd ?? tab?.cwd ?? '',
        branch: summary?.branch ?? null,
        lastActivity: summary?.lastActivity ?? tab?.openedAt ?? 0,
        status: live || tab ? this.statuses.resolve(id, live) : 'done',
        live: live !== undefined || tab !== null,
        tabId: tab?.id ?? null,
        context: (tab && this.contextUsage.get(tab.id)) ?? null,
        pinned: meta.pinned ?? false,
        archived: meta.archived ?? false,
        unread: this.unread.has(key),
        codeMode: summary?.codeMode ?? tab?.codeMode ?? false,
      };
    };
    const known = new Set(this.accounts.list().map((account) => account.id));
    const views = new Map<string, SessionView>();
    for (const { key, id, accountId } of this.index.list()) {
      if (known.has(accountId)) views.set(key, view(key, id, accountId));
    }
    // A new session has no transcript until its first message.
    for (const [key, tab] of tabs) if (!views.has(key)) views.set(key, view(key, tab.sessionId!, tab.accountId));
    return [...views.values()];
  }

  /** Claude Code says why Code Mode did not start, but only in its own terminal. */
  private checkCodeMode(): void {
    for (const tab of this.terminals.list()) {
      const summary = tab.codeMode && tab.sessionId ? this.index.get(sessionKey(tab.accountId, tab.sessionId))?.summary : null;
      if (!summary || summary.codeMode) continue;
      tab.codeMode = false;
      this.ui.codeModeMissing();
    }
  }

  private updateSearchFiles(): void {
    const files = this.index.list().map(({ key, path, size, modifiedAt }) => ({ key, path, size, modifiedAt }));
    const fingerprint = files.map(({ key, size }) => `${key}${size}`).join();
    if (!this.index.ready || fingerprint === this.searchFingerprint) return;
    this.searchFingerprint = fingerprint;
    this.search.setFiles(files);
  }

  private async pollLive(): Promise<void> {
    const live = new Map<string, Map<string, LiveSession>>();
    const logins: typeof this.logins = new Map();
    for (const account of this.accounts.list()) {
      live.set(account.id, await readLiveSessions(account));
      const { signedIn, email } = await this.configs.read(account);
      logins.set(account.id, { signedIn, email });
    }
    const fingerprint = JSON.stringify([[...live].map(([id, sessions]) => [id, [...sessions.values()]]), [...logins]]);
    this.live = live;
    this.logins = logins;
    if (fingerprint !== this.liveFingerprint) {
      this.liveFingerprint = fingerprint;
      this.changed();
    }
  }

  private async locateClaude(): Promise<string | null> {
    this.claude = await findClaude(this.settings.get().claudePath, process.env, this.paths.home);
    return this.claude;
  }

  // ---- attention: unread marks and notifications ----

  setVisibleTabs(tabIds: string[]): void {
    this.visibleTabs = new Set(tabIds);
    this.markSeen();
  }

  /** Clears the unread mark of what the user is looking at. */
  markSeen(): void {
    if (!this.ui.isFocused()) return;
    let dirty = false;
    for (const tab of this.terminals.list()) {
      if (tab.sessionId && this.visibleTabs.has(tab.id)) {
        dirty = this.unread.delete(sessionKey(tab.accountId, tab.sessionId)) || dirty;
      }
    }
    if (dirty) this.changed();
  }

  private trackAttention(sessions: SessionView[]): void {
    for (const session of sessions) {
      if (!session.tabId) {
        this.lastStatus.delete(session.key);
        continue;
      }
      const before = this.lastStatus.get(session.key) ?? 'done';
      if (session.status === before) continue;
      this.lastStatus.set(session.key, session.status);
      clearTimeout(this.attentionTimers.get(session.key));
      if (session.status === 'running') {
        if (this.unread.delete(session.key)) this.changed();
        continue;
      }
      const { key, status } = session;
      this.attentionTimers.set(
        key,
        setTimeout(() => {
          this.attentionTimers.delete(key);
          const current = this.sessionViews().find((view) => view.key === key);
          if (current?.tabId && current.status === status) this.announce(current);
        }, ATTENTION_DELAY_MS),
      );
    }
  }

  private announce(session: SessionView): void {
    const account = this.accounts.find(session.accountId);
    if (!account || (this.ui.isFocused() && this.visibleTabs.has(session.tabId!))) return;
    this.unread.add(session.key);
    this.changed();
    if (this.settings.get().notifications) this.ui.notify(session, account, session.status);
  }

  // ---- calls from Claude Code ----

  private onHook(tabId: string, event: Record<string, unknown>): void {
    const tab = this.terminals.get(tabId);
    if (!tab || typeof event.session_id !== 'string') return;
    if (event.hook_event_name !== 'SessionEnd') this.followSession(tab, event.session_id);
    const status = statusFromHook(event);
    if (status) {
      this.statuses.record(event.session_id, status, Date.now());
      this.changed();
    }
    if (event.hook_event_name === 'StopFailure' && event.error === 'rate_limit') {
      const account = this.accounts.find(tab.accountId);
      if (account) void this.limits.refresh(account);
    }
  }

  private async onStatusline(tabId: string, payload: Record<string, unknown>, raw: string): Promise<string> {
    const tab = this.terminals.get(tabId);
    const context = this.contexts.get(tabId);
    if (!tab || !context) return '';
    if (typeof payload.session_id === 'string') this.followSession(tab, payload.session_id);
    this.limits.applyStatusline(tab.accountId, tabId, payload);
    this.setContextUsage(tabId, parseContextUsage(payload));
    return context.userStatusLine ? runUserStatusLine(context.userStatusLine.command, raw, tab.cwd, context.env) : '';
  }

  private setContextUsage(tabId: string, usage: ContextUsage | null): void {
    if (JSON.stringify(this.contextUsage.get(tabId) ?? null) === JSON.stringify(usage)) return;
    if (usage) this.contextUsage.set(tabId, usage);
    else this.contextUsage.delete(tabId);
    this.changed();
  }

  /** /clear and /resume switch a running terminal to another session. */
  private followSession(tab: Tab, sessionId: string): void {
    if (tab.sessionId === sessionId) return;
    tab.sessionId = sessionId;
    this.contextUsage.delete(tab.id);
    this.changed();
  }

  // ---- accounts ----

  /** Looks for existing config folders and returns how many were added. */
  async discover(): Promise<number> {
    const { home, documents } = this.paths;
    const added = this.accounts.addDiscovered(await discoverAccounts({ home, documents, env: process.env }));
    await this.accountsChanged();
    return added;
  }

  async addAccount(name: string): Promise<Account> {
    const account = await this.accounts.create(name);
    await this.accountsChanged();
    return account;
  }

  async addAccountFolder(folder: string): Promise<Account> {
    const account = this.accounts.addFolder(folder, basename(folder).replace(/^\.+/, ''));
    await this.accountsChanged();
    return account;
  }

  async renameAccount(id: string, name: string): Promise<void> {
    this.accounts.rename(id, name);
    this.changed();
  }

  async removeAccount(id: string): Promise<void> {
    for (const tab of this.terminals.list()) if (tab.accountId === id) this.closeTab(tab.id);
    this.accounts.remove(id);
    await this.accountsChanged();
  }

  async refreshLimits(id: string): Promise<void> {
    const account = this.accounts.find(id);
    if (account) await this.limits.refresh(account);
  }

  private async accountsChanged(): Promise<void> {
    await this.pollLive();
    this.changed();
    void this.index.scan();
  }

  // ---- sessions ----

  async renameSession(key: string, title: string): Promise<void> {
    const trimmed = title.replace(/\s+/g, ' ').trim();
    const session = this.index.get(key);
    if (!trimmed) return;
    this.meta.patch(key, { title: trimmed, titleBefore: session?.summary?.customTitle ?? null });
    this.changed();
    // A running Claude Code owns its file, so leave that one alone. The name is kept here either way.
    const isLive = session && this.live.get(session.accountId)?.has(session.id);
    if (session && !isLive) await appendCustomTitle(session.path, session.id, trimmed).catch(() => undefined);
  }

  setPinned(key: string, pinned: boolean): void {
    this.meta.patch(key, { pinned });
    this.changed();
  }

  setArchived(key: string, archived: boolean): void {
    this.meta.patch(key, { archived });
    this.changed();
  }

  /** Moves the session's files to the Recycle Bin. Refuses while the session is open anywhere. */
  async deleteSession(key: string): Promise<boolean> {
    const session = this.index.get(key);
    if (!session) return false;
    const view = this.sessionViews().find((candidate) => candidate.key === key);
    if (view?.live) return false;
    try {
      await this.ui.trash(session.path);
      const attachments = session.path.replace(/\.jsonl$/i, '');
      if (await isDirectory(attachments)) await this.ui.trash(attachments);
    } catch {
      return false;
    }
    this.meta.remove(key);
    this.index.remove(key);
    return true;
  }

  searchSessions(query: string): Promise<SearchHit[]> {
    return this.search.query(query);
  }

  folderOf(key: string): string | null {
    return this.sessionViews().find((session) => session.key === key)?.cwd || null;
  }

  // ---- tabs ----

  async openTab(request: OpenTabRequest): Promise<OpenTabResult> {
    const account = this.accounts.find(request.accountId);
    if (!account) return { ok: false, error: 'account-missing' };
    const claude = await this.locateClaude();
    if (!claude) return { ok: false, error: 'claude-not-found' };

    let cwd = this.paths.home;
    let sessionId: string | null = null;
    let args: string[];
    let env: Record<string, string>;
    let codeMode = false;
    if (request.kind === 'login') {
      // A new folder goes through Claude Code's full first run, which includes signing in.
      args = (await isFile(configFilePath(account))) ? ['auth', 'login'] : [];
      env = claudeEnv(process.env, account);
    } else {
      const saved = request.sessionId ? this.index.get(sessionKey(account.id, request.sessionId)) : undefined;
      if (request.sessionId && !saved?.summary) return { ok: false, error: 'session-missing' };
      cwd = saved?.summary?.cwd ?? request.cwd ?? '';
      if (!cwd || !(await isDirectory(cwd))) return { ok: false, error: 'folder-missing' };
      sessionId = saved?.id ?? randomUUID();
      codeMode = saved?.summary ? saved.summary.codeMode : this.settings.get().codeMode;
      env = claudeEnv(process.env, account, codeMode);
      const userStatusLine = await readUserStatusLine(account, cwd);
      const settingsPath = join(this.runDirectory, `${request.tabId}.json`);
      await writeFile(settingsPath, JSON.stringify(buildSessionSettings(this.hooks.baseUrl, request.tabId, userStatusLine)));
      this.contexts.set(request.tabId, { userStatusLine, env });
      args = launchArgs({
        ...(saved ? { resume: sessionId } : { newSessionId: sessionId }),
        settingsPath,
        remoteControl: this.settings.get().remoteControl,
      });
    }

    const tab: Tab = { id: request.tabId, accountId: account.id, kind: request.kind, sessionId, cwd, openedAt: Date.now(), codeMode };
    try {
      this.terminals.start(tab, { command: commandFor(claude, args), env, cols: request.cols, rows: request.rows });
    } catch {
      this.contexts.delete(request.tabId);
      return { ok: false, error: 'spawn-failed' };
    }
    this.changed();
    return { ok: true, sessionId };
  }

  closeTab(tabId: string): void {
    this.terminals.close(tabId);
  }

  write(tabId: string, data: string): void {
    this.terminals.write(tabId, data);
  }

  resize(tabId: string, cols: number, rows: number): void {
    this.terminals.resize(tabId, cols, rows);
  }

  private onTabExit(tab: Tab, exitCode: number): void {
    if (tab.sessionId) this.statuses.forget(tab.sessionId);
    this.contexts.delete(tab.id);
    this.contextUsage.delete(tab.id);
    this.limits.forgetTab(tab.id);
    void rm(join(this.runDirectory, `${tab.id}.json`), { force: true });
    this.ui.tabExit(tab.id, exitCode);
    this.changed();
  }
}
