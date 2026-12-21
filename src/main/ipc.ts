import { resolve } from 'node:path';
import { type BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import { translate } from '../i18n';
import type { OpenTabRequest, Settings } from '../shared/types';
import type { Harness } from './harness';
import { frameColors, isTheme } from '../shared/themes';
import { setMiniMode } from './window';

/** Connects each method of LoraApi to the harness. */
export function registerIpc(harness: Harness, getWindow: () => BrowserWindow | null, installUpdate: () => Promise<void>): void {
  const { handle } = ipcMain;
  const on = ipcMain.on.bind(ipcMain);
  const add = (channel: string, run: (...args: never[]) => unknown) =>
    handle.call(ipcMain, channel, (_event, ...args) => run(...(args as never[])));

  const pick = async (properties: ('openFile' | 'openDirectory')[], title: string, filters?: Electron.FileFilter[]) => {
    const window = getWindow();
    if (!window) return null;
    const result = await dialog.showOpenDialog(window, { title, properties, ...(filters && { filters }) });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  };
  const t = (key: Parameters<typeof translate>[1]) => translate(harness.getSettings().language, key);

  add('get-state', () => harness.getState());
  add('update-settings', async (patch: Partial<Settings>) => {
    await harness.updateSettings(patch);
    const window = getWindow();
    if (window && isTheme(patch.theme)) {
      const { background, symbols } = frameColors[patch.theme];
      window.setBackgroundColor(background);
      window.setTitleBarOverlay({ color: background, symbolColor: symbols });
    }
  });

  add('add-account', (name: string) => harness.addAccount(name));
  add('add-existing-account', async () => {
    const folder = await pick(['openDirectory'], t('account.pickFolder'));
    return folder ? harness.addAccountFolder(folder) : null;
  });
  add('rescan-accounts', () => harness.discover());
  add('rename-account', (id: string, name: string) => harness.renameAccount(id, name));
  add('remove-account', (id: string) => harness.removeAccount(id));
  add('refresh-limits', (id: string) => harness.refreshLimits(id));

  add('rename-session', (key: string, title: string) => harness.renameSession(key, title));
  add('set-pinned', (key: string, value: boolean) => harness.setPinned(key, value));
  add('set-archived', (key: string, value: boolean) => harness.setArchived(key, value));
  add('delete-session', (key: string) => harness.deleteSession(key));
  add('search-sessions', (query: string) => harness.searchSessions(query));

  add('pick-folder', () => pick(['openDirectory'], t('newSession.pickFolder')));
  add('pick-claude', () => pick(['openFile'], t('settings.claudePath'), [{ name: 'Claude Code', extensions: ['exe', 'cmd'] }]));
  add('open-folder', async (key: string) => {
    const folder = harness.folderOf(key);
    if (folder) await shell.openPath(folder);
  });

  add('open-tab', (request: OpenTabRequest) => harness.openTab(request));
  add('close-tab', (tabId: string) => harness.closeTab(tabId));
  on('write', (_event, tabId: string, data: string) => harness.write(tabId, data));
  on('resize', (_event, tabId: string, cols: number, rows: number) => harness.resize(tabId, cols, rows));
  on('visible-tabs', (_event, tabIds: string[]) => harness.setVisibleTabs(tabIds));
  on('answer-approval', (_event, tabId: string, allow: boolean) => harness.answerApproval(tabId, allow === true));
  add('handoff', (key: string, accountId: string) => harness.handoff(key, accountId));
  add('get-timeline', () => harness.getTimeline());
  add('set-mini', (on: boolean) => {
    const window = getWindow();
    if (window) setMiniMode(window, on === true);
  });

  add('check-for-updates', () => harness.updates.check(true));
  add('install-update', installUpdate);
  add('mark-news-seen', () => harness.markNewsSeen());

  add('find-media', (tabId: string, candidates: string[]) => harness.findMedia(tabId, candidates));
  on('open-media', (_event, id: string, how: 'app' | 'folder') => {
    const source = harness.media.source(id);
    if (!source || !('path' in source)) return;
    if (how === 'folder') shell.showItemInFolder(resolve(source.path));
    else void shell.openPath(resolve(source.path));
  });

  on('open-external', (_event, url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });
  add('clipboard-only-image', async () => (await clipboard.has('image/png')) && !(await clipboard.has('text/plain')));
}
