import { join } from 'node:path';
import { BrowserWindow, screen } from 'electron';
import { frameColors } from '../shared/themes';
import type { ThemeId } from '../shared/types';
import { JsonStore } from './util/json-store';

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

const MIN_SIZE = { width: 820, height: 480 };
const MINI_SIZE = { width: 380, height: 460 };
/** Where the window was before it became small, so that is what is saved and where it goes back to. */
const beforeMini = new WeakMap<BrowserWindow, Saved>();

export function setMiniMode(window: BrowserWindow, on: boolean): void {
  const saved = beforeMini.get(window);
  if (on === (saved !== undefined)) return;
  if (on) {
    beforeMini.set(window, { bounds: window.getNormalBounds(), maximized: window.isMaximized() });
    if (window.isMaximized()) window.unmaximize();
    const { workArea } = screen.getDisplayMatching(window.getBounds());
    window.setMinimumSize(300, 200);
    window.setBounds({ ...MINI_SIZE, x: workArea.x + workArea.width - MINI_SIZE.width - 16, y: workArea.y + 16 });
    window.setAlwaysOnTop(true, 'floating');
    return;
  }
  beforeMini.delete(window);
  window.setAlwaysOnTop(false);
  window.setMinimumSize(MIN_SIZE.width, MIN_SIZE.height);
  if (saved!.bounds) window.setBounds(saved!.bounds);
  if (saved!.maximized) window.maximize();
}

export function createWindow(storePath: string, theme: ThemeId): BrowserWindow {
  const { background: BACKGROUND, symbols: FOREGROUND } = frameColors[theme] ?? frameColors.night;
  const store = new JsonStore<Saved>(storePath, { bounds: null, maximized: false });
  const { bounds, maximized } = store.get();
  const window = new BrowserWindow({
    width: 1360,
    height: 840,
    ...(bounds && isOnScreen(bounds) ? bounds : {}),
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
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
  window.on('close', () => store.set(beforeMini.get(window) ?? { bounds: window.getNormalBounds(), maximized: window.isMaximized() }));

  // The window only ever shows its own page.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, permission, allow) =>
    allow(permission === 'clipboard-sanitized-write' || permission === 'clipboard-read'),
  );
  void window.loadFile(join(__dirname, 'index.html'));
  return window;
}