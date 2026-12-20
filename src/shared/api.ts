import type { Account, AppState, OpenTabRequest, OpenTabResult, SearchHit, Settings, UpdateView } from './types';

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

  checkForUpdates(): Promise<UpdateView>;
  /** Downloads the new version, installs it and starts the app again. */
  installUpdate(): Promise<void>;
  markNewsSeen(): Promise<void>;

  openExternal(url: string): void;
  clipboardHasOnlyImage(): Promise<boolean>;
  pathForFile(file: File): string;

  onState(listener: (state: AppState) => void): void;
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
