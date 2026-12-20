import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { type ITheme, Terminal } from '@xterm/xterm';
import { h } from './dom';
import { store } from './store';

const theme: ITheme = {
  background: '#0f1213',
  foreground: '#d5dbd7',
  cursor: '#7cc7b5',
  cursorAccent: '#0f1213',
  selectionBackground: '#2f4a45',
  black: '#1a1f20',
  red: '#e5756b',
  green: '#8fc27c',
  yellow: '#dfb45c',
  blue: '#79a9e0',
  magenta: '#c195d8',
  cyan: '#74c4c4',
  white: '#c8cfca',
  brightBlack: '#6c7672',
  brightRed: '#f19389',
  brightGreen: '#abd89a',
  brightYellow: '#f0cb7f',
  brightBlue: '#9cc2ef',
  brightMagenta: '#d6b2e8',
  brightCyan: '#97dada',
  brightWhite: '#f1f5f2',
};

const openLink = (_event: MouseEvent, url: string) => window.lora.openExternal(url);
/** Claude Code reads Escape + Enter as "new line" and Alt+V as "paste image". */
const NEW_LINE = '\x1b\r';
const PASTE_IMAGE = '\x1bv';

/** Browsers drop the oldest WebGL context at 16. The terminals beyond this number use the slower built-in renderer. */
const MAX_WEBGL = 12;
let webglCount = 0;

/** One terminal. It stays alive in the background while its tab is hidden. */
export class TerminalView {
  readonly element = h('div', { className: 'terminal-host' });
  private readonly terminal: Terminal;
  private readonly fit = new FitAddon();
  private webgl: WebglAddon | null = null;
  private opened = false;

  constructor(
    private readonly tabId: string,
    private readonly onFocus: () => void,
  ) {
    this.terminal = new Terminal({
      allowProposedApi: true,
      theme,
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
      fontSize: store.app.settings.fontSize,
      lineHeight: 1.15,
      scrollback: 10_000,
      cursorBlink: true,
      linkHandler: { activate: openLink },
      windowsPty: { backend: 'conpty', buildNumber: store.app.windowsBuild },
    });
    this.terminal.loadAddon(this.fit);
    this.terminal.loadAddon(new WebLinksAddon(openLink));
    this.terminal.loadAddon(new Unicode11Addon());
    this.terminal.unicode.activeVersion = '11';
    this.terminal.onData((data) => window.lora.write(tabId, data));
    this.terminal.onBinary((data) => window.lora.write(tabId, data));
    this.terminal.onResize(({ cols, rows }) => window.lora.resize(tabId, cols, rows));
    this.terminal.attachCustomKeyEventHandler((event) => this.onKey(event));
    this.element.addEventListener('focusin', this.onFocus);
    this.element.addEventListener('contextmenu', (event) => void this.copyOrPaste(event));
    this.element.addEventListener('dragover', (event) => event.preventDefault());
    this.element.addEventListener('drop', (event) => this.onDrop(event));
  }

  /** Puts the terminal into `parent` and returns its size there. */
  attach(parent: HTMLElement): { cols: number; rows: number } {
    if (this.element.parentElement !== parent) parent.append(this.element);
    if (!this.opened) {
      this.opened = true;
      this.terminal.open(this.element);
    }
    this.resize();
    if (!this.webgl && webglCount < MAX_WEBGL) {
      // The browser allows only a few WebGL contexts, so hidden terminals give theirs back.
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => this.releaseWebgl());
        this.terminal.loadAddon(webgl);
        this.webgl = webgl;
        webglCount++;
      } catch {
        // Without WebGL the terminal draws with the slower built-in renderer.
      }
    }
    return { cols: this.terminal.cols, rows: this.terminal.rows };
  }

  detach(): void {
    this.releaseWebgl();
    this.element.remove();
  }

  resize(): void {
    if (this.element.clientWidth > 0 && this.element.clientHeight > 0) this.fit.fit();
  }

  setFontSize(size: number): void {
    if (this.terminal.options.fontSize === size) return;
    this.terminal.options.fontSize = size;
    this.resize();
  }

  focus(): void {
    this.terminal.focus();
  }

  write(data: string): void {
    this.terminal.write(data);
  }

  reset(): void {
    this.terminal.reset();
  }

  dispose(): void {
    this.releaseWebgl();
    this.terminal.dispose();
    this.element.remove();
  }

  private releaseWebgl(): void {
    if (!this.webgl) return;
    webglCount--;
    this.webgl.dispose();
    this.webgl = null;
  }

  private onKey(event: KeyboardEvent): boolean {
    const key = event.key.toLowerCase();
    if (event.key === 'Enter' && event.shiftKey && !event.ctrlKey && !event.altKey) {
      if (event.type === 'keydown') window.lora.write(this.tabId, NEW_LINE);
      event.preventDefault();
      return false;
    }
    if (!event.ctrlKey || event.altKey || event.type !== 'keydown') return true;
    if (key === 'c' && (event.shiftKey || this.terminal.hasSelection())) {
      event.preventDefault();
      this.copy();
      return false;
    }
    if (key === 'v') {
      // Returning false leaves the key to the browser, whose paste event xterm handles.
      void window.lora.clipboardHasOnlyImage().then((image) => image && window.lora.write(this.tabId, PASTE_IMAGE));
      return false;
    }
    return true;
  }

  private copy(): void {
    const selection = this.terminal.getSelection();
    if (selection) void navigator.clipboard.writeText(selection);
    this.terminal.clearSelection();
  }

  /** The right button works like in the Windows terminal: copy a selection, otherwise paste. */
  private async copyOrPaste(event: MouseEvent): Promise<void> {
    event.preventDefault();
    if (this.terminal.hasSelection()) return this.copy();
    const text = await navigator.clipboard.readText().catch(() => '');
    if (text) this.terminal.paste(text);
    this.focus();
  }

  private onDrop(event: DragEvent): void {
    event.preventDefault();
    const paths = [...(event.dataTransfer?.files ?? [])].map((file) => window.lora.pathForFile(file)).filter(Boolean);
    if (!paths.length) return;
    this.terminal.paste(paths.map((path) => (path.includes(' ') ? `"${path}"` : path)).join(' '));
    this.focus();
  }
}
