import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { type BrowserWindow, app, clipboard, dialog, ipcMain, shell } from 'electron';
import { translate } from '../i18n';
import { cleanSettings, exportedSettings } from '../shared/settings';
import { cleanOwnTheme, frameOf } from '../shared/themes';
import type { CardAnswer, CreateOrchestra, OrchestraRules } from '../shared/orchestra';
import type { ExportResult, OpenTabRequest, OwnTheme, Settings } from '../shared/types';
import type { Harness } from './harness';
import type { Log } from './log';
import { setMiniMode } from './window';

const MAX_SETTINGS_FILE = 100_000;

export interface AppActions {
  installUpdate(): Promise<void>;
  /** Takes the keys for the whole of Windows, or returns false and keeps the ones before. */
  registerGlobalShortcut(keys: string): boolean;
  /** Something outside the page depends on the settings. */
  settingsChanged(): void;
}

/** The themes of `added` first, so that none of them is left out when there are too many. */
const withThemes = (known: OwnTheme[], added: OwnTheme[]): OwnTheme[] => [...added, ...known.filter(({ id }) => !added.some((theme) => theme.id === id))];

/** Connects each method of LoraApi to the harness. */
export function registerIpc(harness: Harness, getWindow: () => BrowserWindow | null, actions: AppActions, log: Log): void {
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

  /** What is in a JSON file that the user picks. Null when it holds something else, undefined when none was picked. */
  const readPicked = async (title: string): Promise<unknown> => {
    const path = await pick(['openFile'], title, [{ name: 'JSON', extensions: ['json'] }]);
    if (!path) return undefined;
    const text = await readFile(path, 'utf8').catch(() => '');
    if (text.length > MAX_SETTINGS_FILE) return null;
    try {
      return JSON.parse(text) ?? null;
    } catch {
      return null;
    }
  };

  /** Asks where to save `text` and writes it there. */
  const save = async (text: string, name: string, extension: string): Promise<ExportResult> => {
    const window = getWindow();
    if (!window) return 'cancelled';
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      defaultPath: join(app.getPath('documents'), name),
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    });
    if (canceled || !filePath) return 'cancelled';
    try {
      await writeFile(filePath, text);
      return 'saved';
    } catch (error) {
      log.error('save', error);
      return 'failed';
    }
  };

  const updateSettings = async (patch: Partial<Settings>) => {
    await harness.updateSettings(patch);
    actions.settingsChanged();
    const window = getWindow();
    if (window && (patch.theme || patch.ownThemes)) {
      const { theme, ownThemes } = harness.getSettings();
      const { background, symbols } = frameOf(theme, ownThemes);
      window.setBackgroundColor(background);
      window.setTitleBarOverlay({ color: background, symbolColor: symbols });
    }
  };

  add('get-state', () => harness.getState());
  add('update-settings', ({ globalShortcut: _own, ...patch }: Partial<Settings>) => updateSettings(patch));
  add('set-global-shortcut', async (keys: string) => {
    const { globalShortcut } = cleanSettings({ globalShortcut: keys });
    if (globalShortcut === undefined || !actions.registerGlobalShortcut(globalShortcut)) return false;
    await harness.updateSettings({ globalShortcut });
    return true;
  });
  add('export-settings', () => save(JSON.stringify(exportedSettings(harness.getSettings()), null, 2), 'lora-harness-settings.json', 'json'));
  add('import-settings', async () => {
    const input = await readPicked(t('settings.import'));
    // A program path from a file could start anything, and the keys may be taken on this computer.
    const { claudePath: _path, welcomed: _welcomed, globalShortcut, ...known } = cleanSettings(input);
    if (!Object.keys(known).length) return false;
    // The themes made on this computer stay.
    if (known.ownThemes) known.ownThemes = withThemes(harness.getSettings().ownThemes, known.ownThemes);
    await updateSettings(known);
    if (globalShortcut !== undefined && actions.registerGlobalShortcut(globalShortcut)) await harness.updateSettings({ globalShortcut });
    return true;
  });
  add('export-theme', (id: string): Promise<ExportResult> | ExportResult => {
    const theme = harness.getSettings().ownThemes.find((own) => own.id === id);
    if (!theme) return 'failed';
    const name = theme.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'theme';
    return save(JSON.stringify({ loraTheme: 1, ...theme }, null, 2), `${name}.lora-theme.json`, 'json');
  });
  add('import-theme', async (): Promise<OwnTheme | 'cancelled' | null> => {
    const input = await readPicked(t('studio.import'));
    if (input === undefined) return 'cancelled';
    const theme = cleanOwnTheme(input);
    if (!theme) return null;
    await updateSettings({ ownThemes: withThemes(harness.getSettings().ownThemes, [theme]) });
    return theme;
  });
  add('find-claude', () => harness.findClaude());
  add('open-logs', async () => void (await shell.openPath(log.ensureFolder())));
  add('diagnostics', () =>
    Object.entries({ ...harness.diagnostics(), electron: process.versions.electron, packaged: app.isPackaged })
      .map(([name, value]) => `${name}: ${value}`)
      .join('\n'),
  );
  on('report-error', (_event, text: string) => log.error('window', String(text)));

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
  add('export-session', async (key: string, to: 'file' | 'clipboard'): Promise<ExportResult> => {
    try {
      const result = await harness.exportSession(key);
      if (!result) return 'failed';
      if (to === 'file') return await save(result.text, result.name, 'md');
      await clipboard.writeText(result.text);
      return 'copied';
    } catch (error) {
      log.error('export', error);
      return 'failed';
    }
  });

  add('git-changes', (key: string) => harness.gitChanges(key));
  add('git-diff', (key: string, path: string) => harness.gitDiff(key, path));
  add('show-change', async (key: string, path: string) => {
    const file = await harness.changedFile(key, path);
    if (file) shell.showItemInFolder(resolve(file));
  });
  add('is-repository', (folder: string) => harness.isRepository(folder));
  add('add-worktree', (folder: string, branch: string) => harness.addWorktree(folder, branch));
  add('remove-worktree', (key: string) => harness.removeWorktree(key));

  add('open-tab', (request: OpenTabRequest) => harness.openTab(request));
  add('close-tab', (tabId: string) => harness.closeTab(tabId));
  on('write', (_event, tabId: string, data: string) => harness.write(tabId, data));
  on('resize', (_event, tabId: string, cols: number, rows: number) => harness.resize(tabId, cols, rows));
  on('visible-tabs', (_event, tabIds: string[]) => harness.setVisibleTabs(tabIds));
  on('answer-approval', (_event, tabId: string, allow: boolean) => harness.answerApproval(tabId, allow === true));
  add('plan-continue', (tabId: string, wanted: boolean) => harness.planContinue(tabId, wanted === true));
  add('handoff', (key: string, accountId: string) => harness.handoff(key, accountId));
  add('get-timeline', () => harness.getTimeline());
  add('get-activity', () => harness.getActivity());
  add('set-mini', (on: boolean) => {
    const window = getWindow();
    if (window) setMiniMode(window, on === true);
  });

  const { orchestras } = harness;
  add('adopt-tab', (tabId: string, cols: number, rows: number) => harness.adoptTab(tabId, cols, rows));
  add('get-orchestras', () => orchestras.list());
  add('create-orchestra', (request: CreateOrchestra) => orchestras.create(request));
  add('remove-orchestra', (id: string) => orchestras.remove(id));
  add('set-orchestra-members', (id: string, keys: string[]) => orchestras.setMembers(id, keys));
  add('set-orchestra-rules', (id: string, rules: Partial<OrchestraRules>) => orchestras.setRules(id, rules));
  add('orchestra-say', (id: string, text: string) => orchestras.say(id, text));
  add('orchestra-say-to', (id: string, key: string, text: string) => orchestras.sayTo(id, key, text));
  add('orchestra-answer', (id: string, cardId: string, answer: CardAnswer) => orchestras.answerCard(id, cardId, answer));
  add('orchestra-stop', (id: string) => orchestras.stopAll(id));
  add('interrupt', (key: string) => orchestras.interrupt(key));
  add('get-chat', (key: string, back: boolean) => orchestras.chat(key, back === true));
  add('chat-picture', (key: string, item: string, index: number) => orchestras.picture(key, item, index));
  add('get-glances', (id: string) => orchestras.glances(id));
  add('option-picture', (id: string, cardId: string, index: number) => orchestras.optionPicture(id, cardId, index));

  add('check-for-updates', () => harness.updates.check(true));
  add('install-update', () => actions.installUpdate());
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
