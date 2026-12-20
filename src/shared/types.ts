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
  limits: AccountLimits;
}

export type SessionStatus = 'running' | 'waiting' | 'done';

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
  pinned: boolean;
  archived: boolean;
  unread: boolean;
}

export interface Settings {
  language: Language;
  remoteControl: boolean;
  notifications: boolean;
  fontSize: number;
  /** Empty means "find it automatically". */
  claudePath: string;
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
