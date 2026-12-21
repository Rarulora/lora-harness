import type { MediaRef } from './media';
import type { Account, AppState, HandoffResult, OpenTabRequest, OpenTabResult, SearchHit, Settings, TimelineSpan, UpdateView } from './types';

/** What the preload script exposes to the renderer as window.lora. */
export interface LoraApi {
  getState(): Promise<AppState>;
  updateSettings(patch: Partial<Settings>): Promise<void>;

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

  openTab(request: OpenTabRequest): Promise<OpenTabResult>;
  closeTab(tabId: string): Promise<void>;
  write(tabId: string, data: string): void;
  resize(tabId: string, cols: number, rows: number): void;
  /** Tells the main process which tabs the user can see, so it knows what is unread. */
  setVisibleTabs(tabIds: string[]): void;
  /** Answers the approval a tab waits for, the way a key press in its terminal would. */
  answerApproval(tabId: string, allow: boolean): void;
  /** Copies a session to another account and returns the id of the copy. The original stays as it is. */
  handoff(key: string, accountId: string): Promise<HandoffResult>;
  /** What the open sessions did over the last seven days. */
  getTimeline(): Promise<TimelineSpan[]>;
  /** A small window that stays on top of the others. */
  setMini(on: boolean): Promise<void>;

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