import type { MessageKey } from '../i18n';
import { THEMES } from '../shared/themes';
import type { AccentId, BuiltInTheme, OwnTheme, ThemeId } from '../shared/types';
import { type Point, motion, wave } from './motion';
import { changeSettings, store, t } from './store';
import { type Look, lookOf } from './terminal-themes';
import { TerminalView } from './terminal-view';

const themeNames: Record<BuiltInTheme, MessageKey> = {
  night: 'theme.night',
  light: 'theme.light',
  contrast: 'theme.contrast',
  warm: 'theme.warm',
};

export const accentNames: Record<AccentId, MessageKey> = {
  theme: 'accent.theme',
  mint: 'accent.mint',
  blue: 'accent.blue',
  amber: 'accent.amber',
  violet: 'accent.violet',
  coral: 'accent.coral',
  green: 'accent.green',
};

/** The themes that come with the app, then the user's own. */
export const allThemes = (): { id: ThemeId; name: string }[] => [
  ...THEMES.map((id) => ({ id, name: t(themeNames[id as BuiltInTheme]) })),
  ...store.app.settings.ownThemes.map(({ id, name }) => ({ id, name })),
];

const ownColors = document.createElement('style');
document.head.append(ownColors);

let shown = '';
let previewing = false;
/** A wave has begun, and the picture before it must not change until it is taken. */
let holding = false;

function apply(look: Look): void {
  const sign = `${look.id}${look.css}`;
  if (sign === shown) return;
  shown = sign;
  // The style sheet of the page has the colors of the themes that come with the app.
  if (look.css) ownColors.textContent = look.css;
  Object.assign(document.documentElement.dataset, { theme: look.id, tone: look.tone });
  TerminalView.setLook(look);
}

const show = (id: ThemeId) => apply(lookOf(id, store.app.settings.ownThemes));

/** Makes the page look the way the settings say. The theme waits while the user is trying one on. */
export function syncAppearance(): void {
  const { theme, accent, density, uiFont, sidebar, sidebarHidden, workLight, homeScene } = store.app.settings;
  if (holding) return;
  if (!previewing) show(theme);
  const { dataset } = document.documentElement;
  const wanted = { ...(!previewing && { accent }), density, font: uiFont, motion: motion(), light: workLight ? 'on' : 'off', scene: homeScene ? 'on' : 'off' };
  // Setting a value again would tell those who watch the page that its colors have changed.
  for (const [name, value] of Object.entries(wanted)) if (dataset[name] !== value) dataset[name] = value;
  document.body.classList.toggle('sidebar-right', sidebar === 'right');
  document.body.classList.toggle('sidebar-hidden', sidebarHidden);
}

/** Shows a theme without keeping it. Null goes back to the chosen one. */
export function previewTheme(id: ThemeId | null): void {
  if (holding) return;
  previewing = id !== null;
  show(id ?? store.app.settings.theme);
}

/** Shows a theme that is still being made, with its own accent color. Null goes back to the chosen one. */
export function previewDraft(theme: OwnTheme | null): void {
  previewing = theme !== null;
  if (theme) {
    apply(lookOf(theme.id, [theme]));
    document.documentElement.dataset.accent = 'theme';
  } else syncAppearance();
}

const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

/** Saves a choice about the colors and lets it spread over the window from where the user made it. */
async function spread(patch: Parameters<typeof changeSettings>[0], from?: Point): Promise<void> {
  previewing = false;
  if (motion() !== 'showy' || holding) {
    await changeSettings(patch);
    return syncAppearance();
  }
  // The pointer was on the theme, so the window may show it already. The wave starts from the one before.
  syncAppearance();
  holding = true;
  void changeSettings(patch);
  await frames();
  const release = () => {
    holding = false;
    syncAppearance();
  };
  await wave(release, from);
}

export const chooseTheme = (id: ThemeId, from?: Point): void => void spread({ theme: id }, from);
export const chooseAccent = (accent: AccentId, from?: Point): void => void spread({ accent }, from);

/** Adds an own theme, or the new version of one. Its accent color takes the place of a chosen one. */
export function keepTheme(theme: OwnTheme): void {
  const { ownThemes } = store.app.settings;
  const known = ownThemes.some(({ id }) => id === theme.id);
  void changeSettings({ accent: 'theme', ownThemes: known ? ownThemes.map((own) => (own.id === theme.id ? theme : own)) : [...ownThemes, theme] });
}

export async function forgetTheme(id: ThemeId): Promise<void> {
  const { theme, ownThemes } = store.app.settings;
  await changeSettings({ ownThemes: ownThemes.filter((own) => own.id !== id), ...(theme === id && { theme: 'night' }) });
}
