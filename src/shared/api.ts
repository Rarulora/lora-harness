import type { MediaRef } from './media';
import type { CardAnswer, ChatPage, CreateOrchestra, Glance, Orchestra, OrchestraProblem, OrchestraRules } from './orchestra';
import type {
  Account,
  ActivityView,
  AppState,
  ChangesResult,
  DiffResult,
  ExportResult,
  HandoffResult,
  OpenTabRequest,
  OpenTabResult,
  OwnTheme,
  SearchHit,
  Settings,
  TimelineSpan,
  UpdateView,
  WorktreeResult,
} from './types';

/** What the preload script exposes to the renderer as window.lora. */
export interface LoraApi {
  getState(): Promise<AppState>;
  updateSettings(patch: Partial<Settings>): Promise<void>;
  /** False when another program already uses these keys. Then nothing changes. */
  setGlobalShortcut(keys: string): Promise<boolean>;
  exportSettings(): Promise<ExportResult>;
  /** False when the user chose no file or the file holds no settings. */
  importSettings(): Promise<boolean>;
  /** Writes one own theme to a file, to pass it on. */
  exportTheme(id: string): Promise<ExportResult>;
  /** Adds the theme of a file the user picks. Null when there is none in it, "cancelled" when no file was picked. */
  importTheme(): Promise<OwnTheme | 'cancelled' | null>;
  /** Looks for the Claude Code program again. */
  findClaude(): Promise<boolean>;
  openLogs(): Promise<void>;
  /** Facts about this installation for an error report, without names, paths or addresses. */
  diagnostics(): Promise<string>;
  reportError(text: string): void;

  addAccount(name: string): Promise<Account>;
  addExistingAccount(): Promise<Account | null>;
  rescanAccounts(): Promise<number>;
  renameAccount(id: string, name: string): Promise<void>;
  removeAccount(id: string): Promise<void>;
  refreshLimits(id: string): Promise<void>;

  renameSession(key: string, title: string): Promise<void>;
  setPinned(key: string, value: boolean): Promise<void>;
  setArchived(key: string, value: boolean): Promise<void>;
  deleteSession(key: string): Promise<boolean>;
  searchSessions(query: string): Promise<SearchHit[]>;

  pickFolder(): Promise<string | null>;
  pickClaude(): Promise<string | null>;
  openFolder(key: string): Promise<void>;
  /** Writes the conversation as Markdown, to a file the user picks or to the clipboard. */
  exportSession(key: string, to: 'file' | 'clipboard'): Promise<ExportResult>;

  /** What changed in the folder of a session since the last commit. */
  gitChanges(key: string): Promise<ChangesResult>;
  gitDiff(key: string, path: string): Promise<DiffResult>;
  showChange(key: string, path: string): Promise<void>;
  /** Whether a folder belongs to a git repository, so a worktree can be made from it. */
  isRepository(folder: string): Promise<boolean>;
  addWorktree(folder: string, branch: string): Promise<WorktreeResult>;
  /** Null when it worked, otherwise what git said. */
  removeWorktree(key: string): Promise<string | null>;

  openTab(request: OpenTabRequest): Promise<OpenTabResult>;
  closeTab(tabId: string): Promise<void>;
  write(tabId: string, data: string): void;
  resize(tabId: string, cols: number, rows: number): void;
  /** Tells the main process which tabs the user can see, so it knows what is unread. */
  setVisibleTabs(tabIds: string[]): void;
  /** Answers the approval a tab waits for, the way a key press in its terminal would. */
  answerApproval(tabId: string, allow: boolean): void;
  /** Types "continue" into the tab as soon as the limit of its account has reset. False when the limit is not reached. */
  planContinue(tabId: string, on: boolean): Promise<boolean>;
  /** Copies a session to another account and returns the id of the copy. The original stays as it is. */
  handoff(key: string, accountId: string): Promise<HandoffResult>;
  /** What the open sessions did over the last seven days. */
  getTimeline(): Promise<TimelineSpan[]>;
  /** How much the user wrote per day and project. Ask again while conversations are still being read. */
  getActivity(): Promise<ActivityView>;
  /** A small window that stays on top of the others. */
  setMini(on: boolean): Promise<void>;

  /** Shows the terminal of a session that has been running without one. Returns what it has written, or null when it is gone. */
  adoptTab(tabId: string, cols: number, rows: number): Promise<string | null>;

  getOrchestras(): Promise<Orchestra[]>;
  /** Starts a lead with its team and gives it the first words of the user. */
  createOrchestra(request: CreateOrchestra): Promise<{ id: string } | { error: string }>;
  /** Forgets an orchestra. Its sessions stay. */
  removeOrchestra(id: string): Promise<void>;
  setOrchestraMembers(id: string, keys: string[]): Promise<void>;
  setOrchestraRules(id: string, rules: Partial<OrchestraRules>): Promise<void>;
  /** Null when the message has arrived. */
  orchestraSay(id: string, text: string): Promise<OrchestraProblem | null>;
  orchestraSayTo(id: string, key: string, text: string): Promise<OrchestraProblem | null>;
  orchestraAnswer(id: string, cardId: string, answer: CardAnswer): Promise<void>;
  orchestraStop(id: string): Promise<void>;
  /** Presses Escape in a session that is working. */
  interrupt(key: string): Promise<void>;
  /** The end of a conversation. With `back` one step more of its start. */
  getChat(key: string, back?: boolean): Promise<ChatPage>;
  /** A picture of a conversation as a data address. */
  chatPicture(key: string, item: string, index: number): Promise<string | null>;
  /** What the lead and each session of the team did last. */
  getGlances(id: string): Promise<Glance[]>;
  optionPicture(id: string, cardId: string, index: number): Promise<string | null>;

  checkForUpdates(): Promise<UpdateView>;
  /** Downloads the new version, installs it and starts the app again. */
  installUpdate(): Promise<void>;
  markNewsSeen(): Promise<void>;

  /** Finds the picture or video that text in a terminal names. The candidates are readings of the same text. */
  findMedia(tabId: string, candidates: string[]): Promise<MediaRef | null>;
  /** Opens a found file in its own app, or shows it in its folder. */
  openMedia(id: string, how: 'app' | 'folder'): void;
  openExternal(url: string): void;
  clipboardHasOnlyImage(): Promise<boolean>;
  pathForFile(file: File): string;

  /** Passes an AppState as JSON, because copying one string is much faster than copying every value in it. */
  onState(listener: (state: string) => void): void;
  /** Passes a list of Orchestra as JSON. */
  onOrchestras(listener: (orchestras: string) => void): void;
  onTabData(listener: (tabId: string, data: string) => void): void;
  onTabExit(listener: (tabId: string, exitCode: number) => void): void;
  onFocusTab(listener: (tabId: string) => void): void;
  onCodeModeMissing(listener: () => void): void;
}

declare global {
  interface Window {
    lora: LoraApi;
  }
}