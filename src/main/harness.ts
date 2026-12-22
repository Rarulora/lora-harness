import { randomUUID } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { release } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { translate } from '../i18n';
import { isLimitReached, limitsAt } from '../shared/limits';
import { cleanSettings, defaultSettings } from '../shared/settings';
import type { MediaRef } from '../shared/media';
import type { Orchestra } from '../shared/orchestra';
import type {
  Account,
  AccountLimits,
  ActivityView,
  Approval,
  HandoffResult,
  AppState,
  ChangesResult,
  ContextUsage,
  DiffResult,
  OpenTabRequest,
  OpenTabResult,
  SearchHit,
  SessionStatus,
  SessionView,
  Settings,
  TimelineSpan,
  WorktreeResult,
} from '../shared/types';
import { updatedFrom } from '../shared/whats-new';
import { ClaudeConfigReader, configFilePath } from './accounts/config-file';
import { discoverAccounts } from './accounts/discovery';
import { AccountService } from './accounts/service';
import { changedFilePath, readChanges, readDiff } from './git/changes';
import { repositoryRoot } from './git/run';
import { Worktrees } from './git/worktrees';
import { parseContextUsage } from './hooks/context-usage';
import { HookServer } from './hooks/server';
import { type UserStatusLine, buildSessionSettings } from './hooks/session-settings';
import { readUserStatusLine, runUserStatusLine } from './hooks/user-statusline';
import { LimitsService } from './limits/service';
import { runUsageCommand } from './limits/usage-command';
import { MediaResolver } from './media/resolver';
import { ASK_RULES } from './orchestra/rules';
import { Orchestras } from './orchestra/service';
import { countActivity } from './sessions/activity';
import { exportMarkdown } from './sessions/export';
import { SessionIndex, appendCustomTitle, sessionKey } from './sessions/index';
import { type LiveSession, readLiveSessions } from './sessions/live';
import { SessionMetaStore } from './sessions/meta';
import { SessionSearch } from './sessions/search';
import { StatusTracker, statusFromHook } from './sessions/status';
import { toolDetail } from './sessions/tool-detail';
import { claudeEnv, commandFor, findClaude, launchArgs } from './terminal/claude-cli';
import { type Tab, TerminalManager } from './terminal/manager';
import { isDirectory, isFile } from './util/fs';
import { type UpdateFeed, Updates } from './updates';
import { JsonStore } from './util/json-store';

const LIVE_POLL_MS = 1_500;
const PUBLISH_DELAY_MS = 120;
/** A request that is answered automatically is over before this, so it never reaches the user. */
const ATTENTION_DELAY_MS = 900;
/** A working session writes all the time. Its new text can wait this long to become searchable. */
const SEARCH_UPDATE_MS = 3_000;
const TIMELINE_DAYS = 7;
const TIMELINE_SAVE_MS = 30_000;
/** Shorter stretches are noise, such as a tool that was approved automatically. */
const TIMELINE_MIN_MS = 1_000;
const APPROVAL_DETAIL = 400;
const PLAN_CHECK_MS = 10_000;
/** The clock of this computer can be a little ahead of the one that counts. */
const PLAN_GRACE_MS = 45_000;
/** After this the session goes on even if nobody has reported the new limits yet. */
const PLAN_PATIENCE_MS = 5 * 60_000;

/** The part of a tool call that tells the user what it is about to do. */
function approvalOf(event: Record<string, unknown>, at: number): Approval {
  return { tool: typeof event.tool_name === 'string' ? event.tool_name : '', detail: toolDetail(event.tool_input, APPROVAL_DETAIL), at };
}

/** When the limits that are full now start again. */
function resetOf(limits: AccountLimits, now: number): number {
  const { fiveHour, weekly } = limitsAt(limits, now);
  return Math.max(now, ...[fiveHour, weekly].map(({ usedPercent, resetsAt }) => ((usedPercent ?? 0) >= 100 ? (resetsAt ?? 0) : 0)));
}

export interface HarnessPaths {
  userData: string;
  home: string;
  documents: string;
  searchWorker: string;
}

/** What the harness needs from the window around it. */
export interface HarnessUi {
  version: string;
  /** An AppState as JSON. */
  publish(state: string): void;
  tabData(tabId: string, data: string): void;
  tabExit(tabId: string, exitCode: number): void;
  orchestras(list: Orchestra[]): void;
  isFocused(): boolean;
  notify(session: SessionView, account: Account, status: SessionStatus): void;
  trash(path: string): Promise<void>;
  /** A session that was to start in Code Mode runs without it. */
  codeModeMissing(): void;
}

/** What a session without a visible terminal has written, for the moment its terminal is opened. */
const MAX_BACKGROUND = 400_000;

interface TabContext {
  userStatusLine: UserStatusLine | null;
  env: Record<string, string>;
}

/** Connects the modules: accounts, limits, sessions, hooks and terminals. */
export class Harness {
  readonly accounts: AccountService;
  readonly updates: Updates;
  readonly media: MediaResolver;
  private readonly news: JsonStore<{ seenVersion: string }>;
  private updatedFrom: string | null;
  private readonly settings: JsonStore<Settings>;
  /** The settings file with everything this version cannot use left out. */
  private current: Settings;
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
  private polling: Promise<void> | null = null;
  private publishTimer: NodeJS.Timeout | null = null;
  private published = '';
  private claude: string | null = null;
  private logins = new Map<string, { signedIn: boolean; email: string | null }>();
  private visibleTabs = new Set<string>();
  private readonly unread = new Set<string>();
  /** The session of each tab that is still open after its process ended. */
  private readonly endedTabs = new Map<string, string>();
  private readonly lastStatus = new Map<string, SessionStatus>();
  private readonly attentionTimers = new Map<string, NodeJS.Timeout>();
  /** By session id: the tool each waiting session wants to use. */
  private readonly approvals = new Map<string, Approval>();
  private readonly timeline: JsonStore<{ spans: TimelineSpan[] }>;
  /** By session key: what each open session is doing now and since when. */
  private readonly openSpans = new Map<string, { status: SessionStatus; from: number }>();
  private timelineTimer: NodeJS.Timeout | null = null;
  /** By tab: when a session that has reached its limit goes on by itself. */
  private readonly planned = new Map<string, number>();
  private planTimer: NodeJS.Timeout | null = null;
  private readonly worktrees: Worktrees;
  readonly orchestras: Orchestras;
  /** By tab: the output of sessions that run without a terminal in the window. */
  private readonly background = new Map<string, string>();
  private readonly firstRun: boolean;
  private searchFingerprint = '';
  private searchTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly paths: HarnessPaths,
    private readonly ui: HarnessUi,
    updateFeed: UpdateFeed | null,
  ) {
    const file = (name: string) => join(paths.userData, name);
    this.runDirectory = file('run');
    this.media = new MediaResolver(paths.home);
    this.settings = new JsonStore<Settings>(file('settings.json'), defaultSettings);
    this.current = { ...defaultSettings, ...cleanSettings(this.settings.get()) };
    this.worktrees = new Worktrees(file('worktrees.json'));
    this.accounts = new AccountService(file('accounts.json'), join(paths.home, '.lora-harness', 'accounts'), paths.home);
    this.news = new JsonStore(file('news.json'), { seenVersion: '' });
    this.firstRun = this.accounts.needsDiscovery;
    this.updatedFrom = updatedFrom(this.news.get().seenVersion, !this.accounts.needsDiscovery, ui.version);
    if (!this.updatedFrom) this.markNewsSeen();
    this.updates = new Updates(updateFeed, () => this.current.updateChecks, () => this.changed());
    this.meta = new SessionMetaStore(file('sessions.json'));
    this.timeline = new JsonStore(file('timeline.json'), { spans: [] });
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
      onMcp: (id, message) => this.orchestras.onMcp(id, message),
    });
    this.terminals = new TerminalManager({
      onData: (tabId, data) => {
        const known = this.background.get(tabId);
        if (known === undefined) ui.tabData(tabId, data);
        else this.background.set(tabId, (known + data).slice(-MAX_BACKGROUND));
      },
      onExit: (tab, exitCode) => this.onTabExit(tab, exitCode),
    });
    this.orchestras = new Orchestras(file('orchestras.json'), {
      sessions: () => this.sessionViews(),
      accounts: () => this.accounts.list().map(({ id, name }) => ({ id, name, signedIn: this.logins.get(id)?.signedIn ?? false, limits: this.limits.get(id) })),
      transcript: (key) => this.index.get(key)?.path ?? null,
      open: (request) => this.openBackground(request),
      isReady: (key) => {
        const [accountId = '', id = ''] = key.split(':');
        return this.live.get(accountId)?.has(id) ?? false;
      },
      close: (tabId) => this.closeTab(tabId),
      write: (tabId, data) => this.terminals.write(tabId, data),
      answer: (tabId, allow) => this.answerApproval(tabId, allow),
      handoff: (key, accountId) => this.handoff(key, accountId),
      changes: (key) => this.gitChanges(key),
      addWorktree: (folder, branch) => this.addWorktree(folder, branch),
      rename: (key, title) => this.renameSession(key, title),
      notify: (key, status) => {
        const session = this.sessionViews().find((view) => view.key === key);
        const account = session && this.accounts.find(session.accountId);
        if (account && !ui.isFocused() && this.current.notifications) ui.notify(session, account, status);
      },
      publish: (list) => ui.orchestras(list),
      mcpUrl: (id) => `${this.hooks.baseUrl}/mcp/${id}`,
      file: (name) => join(this.runDirectory, name),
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
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (this.planTimer) clearInterval(this.planTimer);
    this.recordTimeline([]);
    this.saveTimeline();
    this.orchestras.stop();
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
    return this.current;
  }

  async updateSettings(patch: Partial<Settings>): Promise<void> {
    const known = cleanSettings(patch);
    this.current = { ...this.current, ...known };
    this.settings.set(known);
    if (known.claudePath !== undefined) await this.locateClaude();
    this.changed();
  }

  /** Looks for Claude Code again, for example after the user has installed it. */
  async findClaude(): Promise<boolean> {
    const found = (await this.locateClaude()) !== null;
    this.changed();
    return found;
  }

  /** Counts and versions only: nothing in it says who uses the app or what for. */
  diagnostics(): Record<string, string | number | boolean> {
    const views = this.sessionViews();
    const { theme, accent, density, uiFont, language, remoteControl, codeMode, closeToTray } = this.current;
    return {
      version: this.ui.version,
      windows: release(),
      claudeFound: this.claude !== null,
      claudeKind: this.claude?.split('.').at(-1) ?? '',
      ownClaudePath: this.current.claudePath !== '',
      accounts: this.accounts.list().length,
      signedIn: [...this.logins.values()].filter((login) => login.signedIn).length,
      sessions: views.length,
      openTabs: this.terminals.list().length,
      settings: [language, theme, accent, density, uiFont, `remoteControl=${remoteControl}`, `codeMode=${codeMode}`, `closeToTray=${closeToTray}`].join(' '),
    };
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
      settings: this.current,
      claudeFound: this.claude !== null,
      indexing: !this.index.ready,
      version: this.ui.version,
      windowsBuild: Number(release().split('.')[2]) || 0,
      update: this.updates.view,
      updatedFrom: this.updatedFrom,
      firstRun: this.firstRun && !this.current.welcomed,
    };
  }

  /** The news of this version is on the screen, so it does not open again. */
  markNewsSeen(): void {
    this.updatedFrom = null;
    if (this.news.get().seenVersion !== this.ui.version) this.news.set({ seenVersion: this.ui.version });
  }

  /** How many tabs work and how many wait for the user. */
  tabCounts(): { running: number; waiting: number } {
    const open = this.sessionViews().filter((session) => session.tabId);
    const count = (status: SessionStatus) => open.filter((session) => session.status === status).length;
    return { running: count('running'), waiting: count('waiting') };
  }

  runningTabs(): number {
    return this.tabCounts().running;
  }

  private changed(): void {
    this.publishTimer ??= setTimeout(() => {
      this.publishTimer = null;
      this.checkCodeMode();
      const state = this.getState();
      this.trackAttention(state.sessions);
      this.recordTimeline(state.sessions);
      this.orchestras.observe(state.sessions);
      this.updateSearchFiles();
      // As one string, because copying thousands of values between the processes takes far longer.
      const text = JSON.stringify(state);
      if (text === this.published) return;
      this.published = text;
      this.ui.publish(text);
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
      const status = live || tab ? this.statuses.resolve(id, live) : 'done';
      const cwd = summary?.cwd ?? tab?.cwd ?? '';
      const worktree = this.worktrees.find(cwd);
      return {
        key,
        id,
        accountId,
        title: this.meta.titleOf(key, summary),
        cwd,
        project: worktree?.project ?? cwd,
        worktree: worktree !== undefined,
        continuesAt: (tab && this.planned.get(tab.id)) ?? null,
        branch: summary?.branch ?? null,
        lastActivity: summary?.lastActivity ?? tab?.openedAt ?? 0,
        status,
        live: live !== undefined || tab !== null,
        tabId: tab?.id ?? null,
        context: (tab && this.contextUsage.get(tab.id)) ?? null,
        pinned: meta.pinned ?? false,
        archived: meta.archived ?? false,
        unread: this.unread.has(key),
        approval: status === 'waiting' ? (this.approvals.get(id) ?? null) : null,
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
    if (!this.index.ready || this.searchTimer) return;
    const files = this.index.list().map(({ key, path, size, modifiedAt }) => ({ key, path, size, modifiedAt }));
    const fingerprint = files.map(({ key, size }) => `${key}${size}`).join();
    if (fingerprint === this.searchFingerprint) return;
    this.searchFingerprint = fingerprint;
    this.search.setFiles(files);
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      this.updateSearchFiles();
    }, SEARCH_UPDATE_MS);
  }

  /** Calls during a poll share it, so a slow disk never has two of them at work. */
  private pollLive(): Promise<void> {
    this.polling ??= this.readLive().finally(() => (this.polling = null));
    return this.polling;
  }

  private async readLive(): Promise<void> {
    const live = new Map<string, Map<string, LiveSession>>();
    const logins: typeof this.logins = new Map();
    const readings = await Promise.all(
      this.accounts.list().map(async (account) => ({ id: account.id, sessions: await readLiveSessions(account), login: await this.configs.read(account) })),
    );
    for (const { id, sessions, login } of readings) {
      live.set(id, sessions);
      logins.set(id, { signedIn: login.signedIn, email: login.email });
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
    this.claude = await findClaude(this.current.claudePath, process.env, this.paths.home);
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
    for (const [tabId, key] of this.endedTabs) if (this.visibleTabs.has(tabId)) dirty = this.unread.delete(key) || dirty;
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
    // A lead tells the user what they need to know about its team.
    if (!account || this.orchestras.owns(session.key) || (this.ui.isFocused() && this.visibleTabs.has(session.tabId!))) return;
    this.unread.add(session.key);
    this.changed();
    if (this.current.notifications) this.ui.notify(session, account, session.status);
  }

  // ---- approvals ----

  /**
   * Claude Code asks in its own terminal, with "Yes" selected first, and Escape says no. A key press is the only
   * answer that it treats exactly like one from the user, so that is what this sends.
   */
  answerApproval(tabId: string, allow: boolean): void {
    const tab = this.terminals.get(tabId);
    if (!tab?.sessionId || !this.approvals.delete(tab.sessionId)) return;
    this.terminals.write(tabId, allow ? '\r' : '\x1b');
    this.changed();
  }

  // ---- going on after a limit ----

  planContinue(tabId: string, on: boolean): boolean {
    const tab = this.terminals.get(tabId);
    const now = Date.now();
    if (!on) this.planned.delete(tabId);
    else if (!tab?.sessionId || !isLimitReached(this.limits.get(tab.accountId), now)) return false;
    else this.planned.set(tabId, resetOf(this.limits.get(tab.accountId), now));
    if (this.planned.size) this.planTimer ??= setInterval(() => void this.checkPlans(), PLAN_CHECK_MS);
    this.changed();
    return true;
  }

  private async checkPlans(): Promise<void> {
    const now = Date.now();
    for (const [tabId, resetAt] of [...this.planned]) {
      const tab = this.terminals.get(tabId);
      if (!tab?.sessionId) {
        this.planned.delete(tabId);
        continue;
      }
      if (now < resetAt + PLAN_GRACE_MS) continue;
      const limits = this.limits.get(tab.accountId);
      if (isLimitReached(limits, now)) {
        // The other limit is full as well, or this one started again and is full already.
        this.planned.set(tabId, resetOf(limits, now));
        continue;
      }
      if ((limits.updatedAt ?? 0) < resetAt && now < resetAt + PLAN_PATIENCE_MS) continue;
      this.planned.delete(tabId);
      const status = this.statuses.resolve(tab.sessionId, this.live.get(tab.accountId)?.get(tab.sessionId));
      // Enter would answer a question that only the user should answer.
      if (status === 'done') await this.typeContinue(tabId);
    }
    if (!this.planned.size && this.planTimer) {
      clearInterval(this.planTimer);
      this.planTimer = null;
    }
    this.changed();
  }

  /** Escape first, because Claude Code can still show its menu about the limit. */
  private async typeContinue(tabId: string): Promise<void> {
    const { language, continueMessage } = this.current;
    const message = continueMessage.replace(/\p{Cc}+/gu, ' ').trim() || translate(language, 'continue.message');
    for (const keys of ['\x1b', message, '\r']) {
      this.terminals.write(tabId, keys);
      await wait(400);
    }
  }

  // ---- the day strip ----

  private recordTimeline(sessions: SessionView[]): void {
    const now = Date.now();
    const close = (key: string, open: { status: SessionStatus; from: number }) => {
      if (now - open.from >= TIMELINE_MIN_MS) this.timeline.get().spans.push({ key, status: open.status, from: open.from, to: now });
      this.openSpans.delete(key);
      this.saveTimelineLater();
    };
    const live = new Set<string>();
    for (const { key, status, live: isLive } of sessions) {
      if (!isLive) continue;
      live.add(key);
      const open = this.openSpans.get(key);
      if (open?.status === status) continue;
      if (open) close(key, open);
      this.openSpans.set(key, { status, from: now });
    }
    for (const [key, open] of this.openSpans) if (!live.has(key)) close(key, open);
  }

  private saveTimelineLater(): void {
    this.timelineTimer ??= setTimeout(() => this.saveTimeline(), TIMELINE_SAVE_MS);
  }

  private saveTimeline(): void {
    if (this.timelineTimer) clearTimeout(this.timelineTimer);
    this.timelineTimer = null;
    const since = Date.now() - TIMELINE_DAYS * 86_400_000;
    try {
      this.timeline.set({ spans: this.timeline.get().spans.filter((span) => span.to >= since) });
    } catch {
      // Kept in memory. The next change tries again.
    }
  }

  getTimeline(): TimelineSpan[] {
    const now = Date.now();
    const since = now - TIMELINE_DAYS * 86_400_000;
    const open = [...this.openSpans].map(([key, { status, from }]) => ({ key, status, from, to: now }));
    return [...this.timeline.get().spans, ...open].filter((span) => span.to >= since);
  }

  async getActivity(): Promise<ActivityView> {
    const { times, pending } = await this.search.activity();
    const projects = new Map(this.sessionViews().map(({ key, project }) => [key, project]));
    return { counts: countActivity(times, (key) => projects.get(key) ?? ''), pending };
  }

  // ---- calls from Claude Code ----

  private onHook(tabId: string, event: Record<string, unknown>): void {
    const tab = this.terminals.get(tabId);
    if (!tab || typeof event.session_id !== 'string') return;
    if (event.hook_event_name !== 'SessionEnd') this.followSession(tab, event.session_id);
    const status = statusFromHook(event);
    // The user went on without waiting.
    if (event.hook_event_name === 'UserPromptSubmit') {
      this.planned.delete(tabId);
      this.orchestras.onSubmit(event.session_id);
    }
    if (event.hook_event_name === 'PermissionRequest') this.approvals.set(event.session_id, approvalOf(event, Date.now()));
    else if (status && status !== 'waiting') this.approvals.delete(event.session_id);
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
    this.planned.delete(tab.id);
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
    // A poll that is already running does not know the new list.
    await this.polling;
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

  /**
   * Continues a session in another account: its transcript is copied, line by line, into the same project folder
   * of that account under a new id. Claude Code only resumes sessions of its own folder, so a copy is the only way,
   * and the original is never touched.
   */
  async handoff(key: string, accountId: string): Promise<HandoffResult> {
    const session = this.index.get(key);
    const target = this.accounts.find(accountId);
    if (!session?.summary) return { ok: false, error: 'session-missing' };
    if (!target || target.id === session.accountId) return { ok: false, error: 'account-missing' };
    // The tab was closed just before this. Its process can take a moment to go.
    for (let attempt = 0; this.isLive(key); attempt++) {
      if (attempt === 8) return { ok: false, error: 'session-live' };
      await wait(400);
      await this.pollLive();
    }
    const id = randomUUID();
    const folder = join(target.configDir, 'projects', basename(dirname(session.path)));
    try {
      const text = await readFile(session.path, 'utf8');
      await mkdir(folder, { recursive: true });
      const own = new RegExp(`("sessionId"\\s*:\\s*)"${session.id}"`, 'g');
      await writeFile(join(folder, `${id}.jsonl`), text.replace(own, `$1"${id}"`), { flag: 'wx' });
      const attachments = session.path.replace(/\.jsonl$/i, '');
      if (await isDirectory(attachments)) await cp(attachments, join(folder, id), { recursive: true });
    } catch {
      return { ok: false, error: 'copy-failed' };
    }
    const { title } = this.meta.get(key);
    if (title) this.meta.patch(sessionKey(target.id, id), { title, titleBefore: session.summary.customTitle });
    await this.index.scan();
    return this.index.get(sessionKey(target.id, id))?.summary ? { ok: true, sessionId: id } : { ok: false, error: 'copy-failed' };
  }

  private isLive(key: string): boolean {
    return this.sessionViews().find((view) => view.key === key)?.live ?? false;
  }

  searchSessions(query: string): Promise<SearchHit[]> {
    return this.search.query(query);
  }

  folderOf(key: string): string | null {
    return this.sessionViews().find((session) => session.key === key)?.cwd || null;
  }

  async exportSession(key: string): Promise<{ name: string; text: string } | null> {
    const view = this.sessionViews().find((session) => session.key === key);
    const path = this.index.get(key)?.path;
    if (!view || !path) return null;
    const { language } = this.current;
    const date = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short' }).format(view.lastActivity);
    const title = view.title || translate(language, 'session.untitled');
    const text = await exportMarkdown(path, {
      title,
      facts: [view.branch ? `${basename(view.cwd)} (${view.branch})` : basename(view.cwd), date],
      you: translate(language, 'export.you'),
      claude: 'Claude',
    });
    return { name: `${title.replace(/[<>:"/\\|?*\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'session'}.md`, text };
  }

  // ---- git ----

  async gitChanges(key: string): Promise<ChangesResult> {
    const folder = this.folderOf(key);
    return folder && (await isDirectory(folder)) ? readChanges(folder) : { ok: false, error: 'not-repo' };
  }

  async gitDiff(key: string, path: string): Promise<DiffResult> {
    const folder = this.folderOf(key);
    return folder && (await isDirectory(folder)) ? readDiff(folder, path) : { ok: false, error: 'not-repo' };
  }

  async changedFile(key: string, path: string): Promise<string | null> {
    const folder = this.folderOf(key);
    return folder ? changedFilePath(folder, path) : null;
  }

  async isRepository(folder: string): Promise<boolean> {
    if (!(await isDirectory(folder))) return false;
    const root = await repositoryRoot(folder);
    return root !== 'git-missing' && root !== 'not-repo';
  }

  async addWorktree(folder: string, branch: string): Promise<WorktreeResult> {
    if (!(await isDirectory(folder))) return { ok: false, reason: 'not-repo' };
    return this.worktrees.add(folder, branch);
  }

  /** Refuses while a session is open in the worktree. */
  async removeWorktree(key: string): Promise<string | null> {
    const worktree = this.worktrees.find(this.folderOf(key) ?? '');
    if (!worktree) return null;
    if (this.sessionViews().some((view) => view.live && this.worktrees.find(view.cwd)?.path === worktree.path)) return 'open';
    const reason = await this.worktrees.remove(worktree);
    this.changed();
    return reason;
  }

  /** The picture or video that text in a tab's terminal names, or null. */
  async findMedia(tabId: string, candidates: string[]): Promise<MediaRef | null> {
    const tab = this.terminals.get(tabId);
    const key = tab?.sessionId ? sessionKey(tab.accountId, tab.sessionId) : this.endedTabs.get(tabId);
    const session = key ? this.index.get(key) : undefined;
    const account = this.accounts.find(tab?.accountId ?? session?.accountId ?? '');
    const cwd = tab?.cwd ?? session?.summary?.cwd;
    if (!account || !cwd) return null;
    const sessionId = tab?.sessionId ?? session?.id ?? null;
    return this.media.resolve({ cwd, sessionId, configDir: account.configDir, transcript: session?.path ?? null }, candidates);
  }

  // ---- tabs ----

  /** Starts a session for an orchestra. Its terminal is there, but nobody sees it until the user opens it. */
  private async openBackground({ accountId, sessionId, cwd, args }: { accountId: string; sessionId?: string; cwd?: string; args: string[] }) {
    const tabId = randomUUID();
    this.background.set(tabId, '');
    const result = await this.openTab({ tabId, accountId, kind: 'session', ...(sessionId && { sessionId }), ...(cwd && { cwd }), cols: 120, rows: 40 }, args);
    if (result.ok && result.sessionId) return { ok: true as const, tabId, sessionId: result.sessionId };
    this.background.delete(tabId);
    return { ok: false as const, error: result.ok ? 'spawn-failed' : result.error };
  }

  /** The window shows the terminal of such a session from now on. Returns what it has written so far, or null when it is gone. */
  adoptTab(tabId: string, cols: number, rows: number): string | null {
    const written = this.background.get(tabId);
    if (written === undefined || !this.terminals.get(tabId)) return null;
    this.background.delete(tabId);
    // Claude Code draws its screen again only when the size changes.
    this.terminals.resize(tabId, cols, rows > 5 ? rows - 1 : rows + 1);
    setTimeout(() => this.terminals.resize(tabId, cols, rows), 60);
    return written;
  }

  async openTab(request: OpenTabRequest, extra: string[] = []): Promise<OpenTabResult> {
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
      codeMode = saved?.summary ? saved.summary.codeMode : this.current.codeMode;
      env = claudeEnv(process.env, account, codeMode);
      const userStatusLine = await readUserStatusLine(account, cwd);
      const settingsPath = join(this.runDirectory, `${request.tabId}.json`);
      await writeFile(settingsPath, JSON.stringify(buildSessionSettings(this.hooks.baseUrl, request.tabId, userStatusLine, extra.length ? ASK_RULES : [])));
      this.contexts.set(request.tabId, { userStatusLine, env });
      const known = launchArgs({
        ...(saved ? { resume: sessionId } : { newSessionId: sessionId }),
        settingsPath,
        remoteControl: this.current.remoteControl,
      });
      args = [...extra, ...known];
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

  /** Also called for a tab whose process has already ended. */
  closeTab(tabId: string): void {
    this.terminals.close(tabId);
    const key = this.endedTabs.get(tabId);
    this.endedTabs.delete(tabId);
    if (key && this.unread.delete(key)) this.changed();
  }

  closeAllTabs(): void {
    this.terminals.closeAll();
  }

  write(tabId: string, data: string): void {
    this.terminals.write(tabId, data);
  }

  resize(tabId: string, cols: number, rows: number): void {
    this.terminals.resize(tabId, cols, rows);
  }

  private onTabExit(tab: Tab, exitCode: number): void {
    if (tab.sessionId) {
      this.statuses.forget(tab.sessionId);
      this.endedTabs.set(tab.id, sessionKey(tab.accountId, tab.sessionId));
    }
    this.background.delete(tab.id);
    this.contexts.delete(tab.id);
    this.contextUsage.delete(tab.id);
    this.planned.delete(tab.id);
    this.limits.forgetTab(tab.id);
    void rm(join(this.runDirectory, `${tab.id}.json`), { force: true });
    this.ui.tabExit(tab.id, exitCode);
    this.changed();
  }
}