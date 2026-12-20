import { join } from 'node:path';
import { BrowserWindow, screen } from 'electron';
import { JsonStore } from './util/json-store';

const BACKGROUND = '#0c0e0f';
const FOREGROUND = '#8b938f';
export const TITLE_BAR_HEIGHT = 38;

interface Saved {
  bounds: Electron.Rectangle | null;
  maximized: boolean;
}

const isOnScreen = (bounds: Electron.Rectangle) =>
  screen.getAllDisplays().some(({ workArea }) => {
    const x = bounds.x + bounds.width / 2;
    return x > workArea.x && x < workArea.x + workArea.width && bounds.y >= workArea.y - 20 && bounds.y < workArea.y + workArea.height - 60;
  });

export function createWindow(storePath: string): BrowserWindow {
  const store = new JsonStore<Saved>(storePath, { bounds: null, maximized: false });
  const { bounds, maximized } = store.get();
  const window = new BrowserWindow({
    width: 1360,
    height: 840,
    ...(bounds && isOnScreen(bounds) ? bounds : {}),
    minWidth: 820,
    minHeight: 480,
    title: 'Lora Harness',
    backgroundColor: BACKGROUND,
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: BACKGROUND, symbolColor: FOREGROUND, height: TITLE_BAR_HEIGHT - 1 },
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // Terminals keep drawing while another window is in front.
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  if (maximized) window.maximize();
  window.once('ready-to-show', () => window.show());
  window.on('close', () => store.set({ bounds: window.getNormalBounds(), maximized: window.isMaximized() }));

  // The window only ever shows its own page.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, permission, allow) =>
    allow(permission === 'clipboard-sanitized-write' || permission === 'clipboard-read'),
  );
  void window.loadFile(join(__dirname, 'index.html'));
  return window;
}
