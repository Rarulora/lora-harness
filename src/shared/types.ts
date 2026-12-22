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

export type BuiltInTheme = 'night' | 'light' | 'contrast' | 'warm';
export type ThemeId = BuiltInTheme | `own-${string}`;

/** A theme the user has made. All its colors are worked out from these. */
export interface OwnTheme {
  id: `own-${string}`;
  name: string;
  tone: 'dark' | 'light';
  /** 0-100, the darkest to the lightest ground of its tone. */
  depth: number;
  /** 0-360, the color of the ground. */
  hue: number;
  /** 0-100, how much of that color the ground has. */
  tint: number;
  accentHue: number;
  accentTint: number;
  /** 0-100, how far the text stands out. */
  contrast: number;
}

/** "theme" is the color the theme comes with. */
export type AccentId = 'theme' | 'mint' | 'blue' | 'amber' | 'violet' | 'coral' | 'green';

/** One stretch of time in which a session did the same thing. "done" means open and idle. */
export interface TimelineSpan {
  key: string;
  status: SessionStatus;
  from: number;
  to: number;
}

/** How many messages the user wrote on one day in one project. */
export interface ActivityCount {
  /** Local date, as YYYY-MM-DD. */
  day: string;
  project: string;
  count: number;
}

export interface ActivityView {
  counts: ActivityCount[];
  /** Conversations that are still being read. */
  pending: number;
}

export type HandoffResult = { ok: true; sessionId: string } | { ok: false; error: 'session-missing' | 'account-missing' | 'session-live' | 'copy-failed' };

export interface SessionView {
  /** accountId + ':' + session id */
  key: string;
  id: string;
  accountId: string;
  title: string;
  cwd: string;
  /** The folder it is listed under: the repository a worktree belongs to, otherwise `cwd`. */
  project: string;
  /** `cwd` is a worktree that this app has made. */
  worktree: boolean;
  /** When it goes on by itself because its limit has reset, or null. */
  continuesAt: number | null;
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
  accent: AccentId;
  ownThemes: OwnTheme[];
  /** "calm" has only short transitions, "showy" also light and movement. */
  motion: 'showy' | 'calm';
  /** The light that walks behind the home screen. Only with showy motion. */
  homeScene: boolean;
  /** The light and the pulse of sessions that are working. Only with showy motion. */
  workLight: boolean;
  density: 'compact' | 'normal' | 'roomy';
  /** The font around the terminals. */
  uiFont: 'mono' | 'system';
  sidebar: 'left' | 'right';
  sidebarHidden: boolean;
  statusBar: boolean;
  /** The parts in the order they are shown. */
  sidebarParts: PartChoice[];
  railParts: PartChoice[];
  /** Only the shortcuts the user has changed, by command. Empty means "none". */
  shortcuts: Record<string, string>;
  /** Brings the window up from anywhere in Windows. Empty means "none". */
  globalShortcut: string;
  /** Closing the window keeps the sessions running in the notification area. */
  closeToTray: boolean;
  /** Typed into a session when its limit has reset. Empty means the standard words. */
  continueMessage: string;
  /** The guide of the first start has been seen. */
  welcomed: boolean;
}

export interface PartChoice {
  id: string;
  visible: boolean;
}

export type GitError = 'git-missing' | 'not-repo' | 'git-failed';

export interface ChangedFile {
  /** From the root of the repository, with forward slashes. */
  path: string;
  /** Where a renamed file was before. */
  from: string | null;
  kind: 'added' | 'changed' | 'deleted' | 'renamed' | 'untracked' | 'conflict';
  /** Null for binary files and for new ones that git does not know yet. */
  added: number | null;
  removed: number | null;
}

export type ChangesResult = { ok: true; branch: string | null; files: ChangedFile[]; total: number } | { ok: false; error: GitError };
export type DiffResult = { ok: true; text: string; cut: boolean; binary: boolean } | { ok: false; error: GitError };
export type WorktreeResult = { ok: true; cwd: string } | { ok: false; reason: string };
export type ExportResult = 'saved' | 'copied' | 'cancelled' | 'failed';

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
  /** Nothing was set up on this computer yet, so the guide opens. */
  firstRun: boolean;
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
