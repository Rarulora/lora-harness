import { homedir } from 'node:os';
import { join } from 'node:path';
import { BrowserWindow, Menu, app, dialog, shell } from 'electron';
import { translate } from '../i18n';
import { Harness } from './harness';
import { registerIpc } from './ipc';
import { allowMediaScheme, serveMedia } from './media/protocol';
import { showNotification } from './notifications';
import { releaseFeed } from './update-feed';
import { createWindow } from './window';

app.setAppUserModelId('dev.loraharness.app');
allowMediaScheme();

let window: BrowserWindow | null = null;
/** The user has agreed to stop everything for an update. */
let updating = false;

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
      publish: (state) => send('state', state),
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

  /** Asks before working sessions are stopped. */
  const mayStop = (): boolean => {
    const running = harness.runningTabs();
    if (!running || !window) return true;
    const { language } = harness.getSettings();
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      message: translate(language, 'quit.title'),
      detail: translate(language, 'quit.body', { count: running }),
      buttons: [translate(language, 'quit.confirm'), translate(language, 'common.cancel')],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    return choice === 0;
  };

  const installUpdate = async (): Promise<void> => {
    const asked = harness.runningTabs() > 0;
    if (!mayStop() || !(await harness.updates.download())) return;
    // A session may have started working during the download.
    if (!asked && !mayStop()) return harness.updates.postpone();
    updating = true;
    harness.updates.install();
  };

  serveMedia((id) => harness.media.source(id));
  registerIpc(harness, () => window, installUpdate);
  await harness.start();

  window = createWindow(join(app.getPath('userData'), 'window.json'), harness.getSettings().theme);
  window.on('focus', () => {
    window?.flashFrame(false);
    harness.markSeen();
  });
  window.on('close', (event) => {
    if (!updating && !mayStop()) event.preventDefault();
  });
  window.on('closed', () => {
    window = null;
    harness.stop();
    app.quit();
  });
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', showWindow);
  void main().catch((error: unknown) => {
    dialog.showErrorBox('Lora Harness', error instanceof Error ? (error.stack ?? error.message) : String(error));
    app.exit(1);
  });
} else {
  app.quit();
}
