import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import type { ThemeId } from '../shared/types';
import { h } from './dom';
import { MediaLinks } from './media-links';
import { hidePreview } from './media-preview';
import { store, t } from './store';
import { findColors, minimumContrast, terminalThemes } from './terminal-themes';


const openLink = (_event: MouseEvent, url: string) => window.lora.openExternal(url);
const isFileLink = (url: string) => /^file:/i.test(url);
/** Claude Code reads Escape + Enter as "new line" and Alt+V as "paste image". */
const NEW_LINE = '\x1b\r';
const PASTE_IMAGE = '\x1bv';

/** Browsers drop the oldest WebGL context at 16. The terminals beyond this number use the slower built-in renderer. */
const MAX_WEBGL = 12;
/** Making a context takes longer than everything else about showing a tab, so the terminals hidden last keep theirs. */
const MAX_HIDDEN_WEBGL = 6;
/** The terminals that have a context. The one shown last is at the end. */
const withWebgl = new Set<TerminalView>();
const hiddenWithWebgl = () => [...withWebgl].filter((view) => !view.element.isConnected);
/** A line of nothing but the frame Claude Code draws around its prompt. */
const FRAME_ONLY = /^[\s─━═│┃╭╮╰╯┌┐└┘├┤>]*$/;

/** One terminal. It stays alive in the background while its tab is hidden. */
export class TerminalView {
  readonly element = h('div', { className: 'terminal-host' });
  private readonly terminal: Terminal;
  private readonly media: MediaLinks;
  private readonly fit = new FitAddon();
  private webgl: WebglAddon | null = null;
  private opened = false;
  private readonly search = new SearchAddon();
  private findBar: { bar: HTMLElement; input: HTMLInputElement; count: HTMLElement } | null = null;
  private static readonly all = new Set<TerminalView>();
  private static theme: ThemeId = 'night';

  static setTheme(id: ThemeId): void {
    TerminalView.theme = id;
    for (const view of TerminalView.all) view.applyTheme();
  }

  constructor(
    private readonly tabId: string,
    private readonly onFocus: () => void,
  ) {
    this.terminal = new Terminal({
      allowProposedApi: true,
      theme: terminalThemes[TerminalView.theme],
      minimumContrastRatio: minimumContrast[TerminalView.theme],
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
      fontSize: store.app.settings.fontSize,
      lineHeight: 1.15,
      scrollback: 10_000,
      cursorBlink: true,
      linkHandler: {
        activate: (event, url) => (isFileLink(url) ? void this.media.open(url) : openLink(event, url)),
        hover: (event, url) => isFileLink(url) && void this.media.hover(event, url),
        leave: hidePreview,
        allowNonHttpProtocols: true,
      },
      windowsPty: { backend: 'conpty', buildNumber: store.app.windowsBuild },
    });
    this.terminal.loadAddon(this.fit);
    this.terminal.loadAddon(new WebLinksAddon(openLink));
    this.media = new MediaLinks(tabId, this.terminal);
    this.terminal.registerLinkProvider(this.media);
    this.terminal.loadAddon(new Unicode11Addon());
    this.terminal.loadAddon(this.search);
    this.search.onDidChangeResults(({ resultIndex, resultCount }) => {
      if (!this.findBar) return;
      this.findBar.count.textContent = resultCount ? `${resultIndex >= 0 ? resultIndex + 1 : '?'}/${resultCount}` : t('find.none');
    });
    TerminalView.all.add(this);
    this.terminal.unicode.activeVersion = '11';
    this.terminal.onData((data) => window.lora.write(tabId, data));
    this.terminal.onBinary((data) => window.lora.write(tabId, data));
    this.terminal.onResize(({ cols, rows }) => window.lora.resize(tabId, cols, rows));
    this.terminal.attachCustomKeyEventHandler((event) => this.onKey(event));
    this.element.addEventListener('focusin', this.onFocus);
    this.element.addEventListener('contextmenu', (event) => {
      if (!this.findBar?.bar.contains(event.target as Node)) void this.copyOrPaste(event);
    });
    this.element.addEventListener('dragover', (event) => event.preventDefault());
    this.element.addEventListener('drop', (event) => this.onDrop(event));
  }

  /** Puts the terminal into `parent` and returns its size there. */
  attach(parent: HTMLElement): { cols: number; rows: number } {
    const moved = this.element.parentElement !== parent;
    if (moved) parent.append(this.element);
    if (!this.opened) {
      this.opened = true;
      this.terminal.open(this.element);
    }
    this.resize();
    if (!this.webgl) this.createWebgl();
    else {
      withWebgl.delete(this);
      withWebgl.add(this);
      // The browser may have thrown the picture away while the terminal was hidden.
      if (moved) this.terminal.refresh(0, this.terminal.rows - 1);
    }
    return { cols: this.terminal.cols, rows: this.terminal.rows };
  }

  detach(): void {
    if (!this.element.isConnected) return;
    this.element.remove();
    for (const view of hiddenWithWebgl().slice(0, -MAX_HIDDEN_WEBGL)) view.releaseWebgl();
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

  /** The last lines with text, as plain text, for the control tower. */
  lastLines(count: number): string[] {
    const buffer = this.terminal.buffer.active;
    const lines: string[] = [];
    for (let y = buffer.length - 1; y >= 0 && lines.length < count; y--) {
      const text = buffer.getLine(y)?.translateToString(true) ?? '';
      if (FRAME_ONLY.test(text)) continue;
      lines.unshift(text);
    }
    return lines;
  }

  /** Ctrl+F: a search bar over the terminal. Enter goes to the next match, Shift+Enter back, Escape closes it. */
  openFind(): void {
    this.findBar ??= this.createFindBar();
    const { bar, input } = this.findBar;
    bar.hidden = false;
    input.placeholder = t('find.placeholder');
    input.focus();
    input.select();
    if (input.value) this.find(1, true);
  }

  private createFindBar(): NonNullable<TerminalView['findBar']> {
    const input = h('input', {
      type: 'text',
      className: 'find-input',
      spellcheck: false,
      'aria-label': t('find.placeholder'),
      onInput: () => this.find(1, true),
      onKeydown: (event: KeyboardEvent) => {
        if (event.key === 'Enter') this.find(event.shiftKey ? -1 : 1);
        else if (event.key === 'Escape') this.closeFind();
        else return;
        event.preventDefault();
        event.stopPropagation();
      },
    });
    const count = h('span', { className: 'find-count', 'aria-live': 'polite' });
    const button = (label: string, text: string, run: () => void) =>
      h('button', { type: 'button', title: label, 'aria-label': label, onClick: run }, text);
    const bar = h(
      'div',
      { className: 'find-bar' },
      input,
      count,
      button(t('find.previous'), '↑', () => this.find(-1)),
      button(t('find.next'), '↓', () => this.find(1)),
      button(t('find.close'), '×', () => this.closeFind()),
    );
    this.element.append(bar);
    return { bar, input, count };
  }

  private find(direction: 1 | -1, incremental = false): void {
    if (!this.findBar) return;
    const { input, count } = this.findBar;
    if (!input.value) {
      this.search.clearDecorations();
      count.textContent = '';
      return;
    }
    const { match, active } = findColors[TerminalView.theme];
    const decorations = { matchBackground: match, matchOverviewRuler: match, activeMatchBackground: active, activeMatchColorOverviewRuler: active };
    const options = { decorations, incremental: incremental && direction === 1 };
    const hit = direction === 1 ? this.search.findNext(input.value, options) : this.search.findPrevious(input.value, options);
    if (!hit) count.textContent = t('find.none');
  }

  private closeFind(): void {
    if (!this.findBar) return;
    this.findBar.bar.hidden = true;
    this.search.clearDecorations();
    this.terminal.clearSelection();
    this.focus();
  }

  private applyTheme(): void {
    this.terminal.options.theme = terminalThemes[TerminalView.theme];
    this.terminal.options.minimumContrastRatio = minimumContrast[TerminalView.theme];
    if (this.findBar && !this.findBar.bar.hidden) this.find(1, true);
  }

  dispose(): void {
    TerminalView.all.delete(this);
    this.releaseWebgl();
    hidePreview();
    this.terminal.dispose();
    this.element.remove();
  }

  /** The browser allows only a few contexts, so a visible terminal takes one from a hidden one. */
  private createWebgl(): void {
    if (withWebgl.size >= MAX_WEBGL) hiddenWithWebgl()[0]?.releaseWebgl();
    if (withWebgl.size >= MAX_WEBGL) return;
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => this.releaseWebgl());
      this.terminal.loadAddon(webgl);
      this.webgl = webgl;
      withWebgl.add(this);
    } catch {
      // Without WebGL the terminal draws with the slower built-in renderer.
    }
  }

  private releaseWebgl(): void {
    withWebgl.delete(this);
    this.webgl?.dispose();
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