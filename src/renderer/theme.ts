import type { MessageKey } from '../i18n';
import type { ThemeId } from '../shared/types';
import { store } from './store';
import { TerminalView } from './terminal-view';

export const themeNames: Record<ThemeId, MessageKey> = {
  night: 'theme.night',
  light: 'theme.light',
  contrast: 'theme.contrast',
  warm: 'theme.warm',
};

let shown: ThemeId | null = null;
let previewing = false;

function show(id: ThemeId): void {
  if (id === shown) return;
  shown = id;
  document.documentElement.dataset.theme = id;
  TerminalView.setTheme(id);
}

/** Follows the setting, except while the user is trying a theme on. */
export function syncTheme(): void {
  if (!previewing) show(store.app.settings.theme);
}

/** Shows a theme without keeping it. Null goes back to the chosen one. */
export function previewTheme(id: ThemeId | null): void {
  previewing = id !== null;
  show(id ?? store.app.settings.theme);
}

export function chooseTheme(id: ThemeId): void {
  previewing = false;
  store.app.settings = { ...store.app.settings, theme: id };
  show(id);
  void window.lora.updateSettings({ theme: id });
}
