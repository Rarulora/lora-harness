import { homedir } from 'node:os';
import { join } from 'node:path';
import { BrowserWindow, Menu, Notification, app, dialog, globalShortcut, shell } from 'electron';
import { translate } from '../i18n';
import { frameOf } from '../shared/themes';
import { guardExit } from './exit-guard';
import { Harness } from './harness';
import { registerIpc } from './ipc';
import { Log } from './log';
import { allowMediaScheme, serveMedia } from './media/protocol';
import { showNotification } from './notifications';
import { TrayIcon } from './tray';
import { releaseFeed } from './update-feed';
import { createWindow } from './window';

app.setAppUserModelId('dev.loraharness.app');
allowMediaScheme();

let window: BrowserWindow | null = null;
/** The user has agreed to stop everything for an update. */
let updating = false;
/** A page that fails again this soon would only go on failing. */
const CRASH_LOOP_MS = 30_000;
/** The app was asked to end, by the menu in the notification area or by Windows, and not just its window to close. */
let quitting = false;
app.on('before-quit', () => (quitting = true));

const log = new Log(join(app.getPath('userData'), 'logs'));
process.on('uncaughtException', (error) => log.error('main', error));
process.on('unhandledRejection', (error) => log.error('main', error));
app.on('child-process-gone', (_event, { type, reason, exitCode }) => {
  if (reason !== 'clean-exit') log.error('process', `${type} ${reason} ${exitCode}`);
});

const send = (channel: string, ...args: unknown[]) => {
  if (window && !window.isDestroyed()) window.webContents.send(channel, ...args);
};

function showWindow(): void {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

async function main(): Promise<void> {
  await app.whenReady();
  Menu.setApplicationMenu(null);

  const harness = new Harness(
    {
      userData: app.getPath('userData'),
      home: homedir(),
      documents: app.getPath('documents'),
      searchWorker: join(__dirname, 'search-worker.js'),
    },
    {
      version: app.getVersion(),
      publish: (state) => {
        send('state', state);
        // The last changes come while the app ends, when the icon must not come back.
        if (window) updateTray();
      },
      orchestras: (list) => send('orchestras', JSON.stringify(list)),
      tabData: (tabId, data) => send('tab-data', tabId, data),
      tabExit: (tabId, exitCode) => send('tab-exit', tabId, exitCode),
      isFocused: () => window?.isFocused() ?? false,
      notify: (session, account, status) => {
        showNotification(harness.getSettings().language, session, account, status, () => {
          showWindow();
          send('focus-tab', session.tabId);
        });
        if (status === 'waiting') window?.flashFrame(true);
      },
      trash: (path) => shell.trashItem(path),
      codeModeMissing: () => send('code-mode-missing'),
    },
    app.isPackaged ? releaseFeed() : null,
  );

  const tray = new TrayIcon({ show: showWindow, quit: () => app.quit() });
  /** The window is closed but the sessions go on. */
  let inTray = false;
  function updateTray(): void {
    const { running, waiting } = harness.tabCounts();
    const { closeToTray, language } = harness.getSettings();
    tray.update(closeToTray || inTray, language, running, waiting);
  }
  const hideToTray = () => {
    const { language, notifications } = harness.getSettings();
    if (!inTray && notifications && Notification.isSupported()) {
      new Notification({ title: 'Lora Harness', body: translate(language, 'tray.hidden'), silent: true }).show();
    }
    inTray = true;
    updateTray();
    window?.hide();
  };

  /** Asks before working sessions are stopped. With `orTray` they can also go on without the window. */
  const askToStop = (orTray: boolean): 'stop' | 'tray' | 'cancel' => {
    const running = harness.runningTabs();
    if (!running || !window) return 'stop';
    const { language } = harness.getSettings();
    if (!window.isVisible()) showWindow();
    const answers = orTray ? (['stop', 'tray', 'cancel'] as const) : (['stop', 'cancel'] as const);
    const labels = { stop: 'quit.confirm', tray: 'quit.tray', cancel: 'common.cancel' } as const;
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      message: translate(language, 'quit.title'),
      detail: translate(language, 'quit.body', { count: running }),
      buttons: answers.map((answer) => translate(language, labels[answer])),
      defaultId: 1,
      cancelId: answers.length - 1,
      noLink: true,
    });
    return answers[choice] ?? 'cancel';
  };
  const mayStop = () => askToStop(false) === 'stop';

  const installUpdate = async (): Promise<void> => {
    const asked = harness.runningTabs() > 0;
    if (!mayStop() || !(await harness.updates.download())) return;
    // A session may have started working during the download.
    if (!asked && !mayStop()) return harness.updates.postpone();
    updating = true;
    harness.updates.install();
  };

  serveMedia((id) => harness.media.source(id));

  const summon = () => {
    if (!window) return;
    if (window.isVisible() && window.isFocused()) window.minimize();
    else showWindow();
  };
  let registered = '';
  const registerGlobalShortcut = (keys: string): boolean => {
    if (keys === registered) return true;
    try {
      // Throws for keys that Windows does not know.
      if (keys && !globalShortcut.register(keys, summon)) return false;
    } catch {
      return false;
    }
    if (registered) globalShortcut.unregister(registered);
    registered = keys;
    return true;
  };

  registerIpc(harness, () => window, { installUpdate, registerGlobalShortcut, settingsChanged: updateTray }, log);
  await harness.start();
  const { globalShortcut: wanted } = harness.getSettings();
  if (!registerGlobalShortcut(wanted)) log.error('shortcut', `${wanted} is taken`);
  updateTray();

  const { theme, ownThemes } = harness.getSettings();
  window = createWindow(join(app.getPath('userData'), 'window.json'), frameOf(theme, ownThemes));
  window.on('focus', () => {
    window?.flashFrame(false);
    harness.markSeen();
  });
  window.on('show', () => {
    inTray = false;
    updateTray();
  });
  window.on('close', (event) => {
    if (updating) return;
    const answer = !quitting && harness.getSettings().closeToTray ? 'tray' : askToStop(!quitting);
    if (answer === 'stop') return;
    event.preventDefault();
    quitting = false;
    if (answer === 'tray') hideToTray();
  });
  let crashedAt = 0;
  window.webContents.on('render-process-gone', (_event, { reason, exitCode }) => {
    if (reason === 'clean-exit') return;
    log.error('window', `${reason} ${exitCode}`);
    const again = Date.now() - crashedAt < CRASH_LOOP_MS;
    crashedAt = Date.now();
    if (again) {
      dialog.showErrorBox('Lora Harness', translate(harness.getSettings().language, 'error.window', { folder: log.folder }));
      harness.closeAllTabs();
      app.quit();
      return;
    }
    // The new page cannot take over running terminals. Its tabs come back and can be resumed.
    harness.closeAllTabs();
    window?.webContents.reload();
  });
  window.on('closed', () => {
    window = null;
    globalShortcut.unregisterAll();
    tray.update(false, 'en', 0, 0);
    harness.stop();
    guardExit();
    app.quit();
  });
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', showWindow);
  void main().catch((error: unknown) => {
    log.error('start', error);
    dialog.showErrorBox('Lora Harness', error instanceof Error ? (error.stack ?? error.message) : String(error));
    app.exit(1);
  });
} else {
  app.quit();
}
