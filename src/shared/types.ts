/** Types shared by the main process and the renderer. */

export type Language = 'en' | 'tr';

export interface Account {
  id: string;
  name: string;
  /** Absolute path of the Claude Code config folder. */
  configDir: string;
  /** True for Claude Code's own default folder, which must be used without CLAUDE_CONFIG_DIR. */
  isDefault: boolean;
}

export interface LimitWindow {
  /** 0-100, or null when Claude Code has not reported it. */
  usedPercent: number | null;
  /** Epoch milliseconds, or null when not reported. */
  resetsAt: number | null;
}

export type LimitSource = 'statusline' | 'usage';

export interface AccountLimits {
  fiveHour: LimitWindow;
  weekly: LimitWindow;
  updatedAt: number | null;
  source: LimitSource | null;
}

export interface AccountView extends Account {
  signedIn: boolean;
  /** The address the account is signed in with. Shown only, never stored. */
  email: string | null;
  limits: AccountLimits;
}

export interface ContextUsage {
  /** 0-100, as Claude Code reports it: 100 is the point where it compacts the conversation by itself. */
  usedPercent: number;
  tokens: number;
  /** The most the model can hold, or null when not reported. */
  windowSize: number | null;
}

export type SessionStatus = 'running' | 'waiting' | 'done';

/** What a session waiting for approval wants to do, as its PermissionRequest hook said. */
export interface Approval {
  tool: string;
  /** The command, file or address it is about, cut to a few hundred characters. */
  detail: string;
  at: number;
}

export type ThemeId = 'night' | 'light' | 'contrast' | 'warm';

/** One stretch of time in which a session did the same thing. "done" means open and idle. */
export interface TimelineSpan {
  key: string;
  status: SessionStatus;
  from: number;
  to: number;
}

export type HandoffResult = { ok: true; sessionId: string } | { ok: false; error: 'session-missing' | 'account-missing' | 'session-live' | 'copy-failed' };

export interface SessionView {
  /** accountId + ':' + session id */
  key: string;
  id: string;
  accountId: string;
  title: string;
  cwd: string;
  branch: string | null;
  lastActivity: number;
  status: SessionStatus;
  /** A Claude Code process has this session open right now. */
  live: boolean;
  /** The tab in this app that shows the session, if any. */
  tabId: string | null;
  /** Null when the session is not open in this app or Claude Code has not reported it. */
  context: ContextUsage | null;
  pinned: boolean;
  archived: boolean;
  unread: boolean;
  /** Set while the session waits for the user to approve a tool. */
  approval: Approval | null;
  /** A session is always resumed in the mode it was started in. */
  codeMode: boolean;
}

export interface Settings {
  language: Language;
  remoteControl: boolean;
  /** Lists only Code Mode sessions and starts new sessions in Code Mode. */
  codeMode: boolean;
  notifications: boolean;
  fontSize: number;
  /** Look for new versions of this app on GitHub. */
  updateChecks: boolean;
  /** Empty means "find it automatically". */
  claudePath: string;
  theme: ThemeId;
}

export interface UpdateView {
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'installing' | 'failed' | 'unsupported';
  version: string | null;
  percent: number;
  error: string | null;
}

export interface AppState {
  accounts: AccountView[];
  sessions: SessionView[];
  settings: Settings;
  claudeFound: boolean;
  indexing: boolean;
  version: string;
  /** The terminal needs it to match the way this version of Windows wraps lines. */
  windowsBuild: number;
  update: UpdateView;
  /** Set on the first start after an update: the version the user had before. */
  updatedFrom: string | null;
}

export type TabKind = 'session' | 'login';

export interface OpenTabRequest {
  tabId: string;
  accountId: string;
  kind: TabKind;
  /** Resume this session. Omit to start a new one. */
  sessionId?: string;
  /** Folder for a new session. */
  cwd?: string;
  cols: number;
  rows: number;
}

export type OpenTabError = 'claude-not-found' | 'folder-missing' | 'session-missing' | 'account-missing' | 'spawn-failed';

export type OpenTabResult = { ok: true; sessionId: string | null } | { ok: false; error: OpenTabError };

export interface SearchHit {
  key: string;
  snippet: string;
}
