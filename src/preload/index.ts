import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { LoraApi } from '../shared/api';

const call =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(channel, ...args);
const listen = (channel: string, listener: (...args: never[]) => void) =>
  void ipcRenderer.on(channel, (_event, ...args) => listener(...(args as never[])));

const api: LoraApi = {
  getState: call('get-state'),
  updateSettings: call('update-settings'),
  addAccount: call('add-account'),
  addExistingAccount: call('add-existing-account'),
  rescanAccounts: call('rescan-accounts'),
  renameAccount: call('rename-account'),
  removeAccount: call('remove-account'),
  refreshLimits: call('refresh-limits'),
  renameSession: call('rename-session'),
  setPinned: call('set-pinned'),
  setArchived: call('set-archived'),
  deleteSession: call('delete-session'),
  searchSessions: call('search-sessions'),
  pickFolder: call('pick-folder'),
  pickClaude: call('pick-claude'),
  openFolder: call('open-folder'),
  openTab: call('open-tab'),
  closeTab: call('close-tab'),
  write: (tabId, data) => ipcRenderer.send('write', tabId, data),
  resize: (tabId, cols, rows) => ipcRenderer.send('resize', tabId, cols, rows),
  setVisibleTabs: (tabIds) => ipcRenderer.send('visible-tabs', tabIds),
  answerApproval: (tabId, allow) => ipcRenderer.send('answer-approval', tabId, allow),
  handoff: call('handoff'),
  getTimeline: call('get-timeline'),
  setMini: call('set-mini'),
  checkForUpdates: call('check-for-updates'),
  installUpdate: call('install-update'),
  markNewsSeen: call('mark-news-seen'),
  findMedia: call('find-media'),
  openMedia: (id, how) => ipcRenderer.send('open-media', id, how),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  clipboardHasOnlyImage: call('clipboard-only-image'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onState: (listener) => listen('state', listener),
  onTabData: (listener) => listen('tab-data', listener),
  onTabExit: (listener) => listen('tab-exit', listener),
  onFocusTab: (listener) => listen('focus-tab', listener),
  onCodeModeMissing: (listener) => listen('code-mode-missing', listener),
};

contextBridge.exposeInMainWorld('lora', api);
