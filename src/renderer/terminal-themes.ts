import type { ITheme } from '@xterm/xterm';
import { buildTheme } from '../shared/themes';
import type { BuiltInTheme, OwnTheme, ThemeId } from '../shared/types';

const night: ITheme = {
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

const light: ITheme = {
  background: '#fbfaf7',
  foreground: '#1f2524',
  cursor: '#19806c',
  cursorAccent: '#fbfaf7',
  selectionBackground: '#bfe0d7',
  black: '#2b3130',
  red: '#b8382a',
  green: '#3d7a2c',
  yellow: '#8a6408',
  blue: '#2a62a8',
  magenta: '#8a4aa8',
  cyan: '#1f7a7a',
  white: '#6b7370',
  brightBlack: '#58605d',
  brightRed: '#d0473a',
  brightGreen: '#4d8f3a',
  brightYellow: '#a8780f',
  brightBlue: '#3a76c2',
  brightMagenta: '#a05ac0',
  brightCyan: '#2a9090',
  brightWhite: '#1f2524',
};

const contrast: ITheme = {
  background: '#000000',
  foreground: '#ffffff',
  cursor: '#3ff0c8',
  cursorAccent: '#000000',
  selectionBackground: '#1f5f55',
  black: '#3a3a3a',
  red: '#ff6b5e',
  green: '#7dff6b',
  yellow: '#ffe14a',
  blue: '#6bb6ff',
  magenta: '#ff8cff',
  cyan: '#4af0ff',
  white: '#e6e6e6',
  brightBlack: '#9a9a9a',
  brightRed: '#ff9a90',
  brightGreen: '#a6ff9a',
  brightYellow: '#fff08a',
  brightBlue: '#a0d0ff',
  brightMagenta: '#ffb5ff',
  brightCyan: '#9af8ff',
  brightWhite: '#ffffff',
};

const warm: ITheme = {
  background: '#1c1611',
  foreground: '#eadfd2',
  cursor: '#e8a46a',
  cursorAccent: '#1c1611',
  selectionBackground: '#4a3526',
  black: '#2a211a',
  red: '#e76f51',
  green: '#a7c080',
  yellow: '#e9c46a',
  blue: '#8fb0d8',
  magenta: '#d3869b',
  cyan: '#83c0b0',
  white: '#d8cbbb',
  brightBlack: '#7d6e60',
  brightRed: '#f4978e',
  brightGreen: '#c3d9a0',
  brightYellow: '#f4d78d',
  brightBlue: '#b0c9e8',
  brightMagenta: '#e3a8b8',
  brightCyan: '#a6d6c9',
  brightWhite: '#fbf3ea',
};

const terminalThemes: Record<BuiltInTheme, ITheme> = { night, light, contrast, warm };

/** Claude Code paints with colors meant for a dark terminal. On a light one xterm brightens them until they can be read. */
const minimumContrast: Record<BuiltInTheme, number> = { night: 1, light: 4.5, contrast: 4.5, warm: 1 };

interface FindColors {
  match: string;
  active: string;
}

/** Everything a theme changes outside the style sheet of the page. */
export interface Look {
  id: ThemeId;
  tone: 'dark' | 'light';
  terminal: ITheme;
  minimumContrast: number;
  find: FindColors;
  /** The colors of the page, for a theme the style sheet does not know. */
  css: string;
}

/** Marks for the matches of "find in terminal". The search addon needs #RRGGBB. */
const findColors: Record<BuiltInTheme, FindColors> = {
  night: { match: '#4a4020', active: '#2f6b5e' },
  light: { match: '#f3dd9a', active: '#9fd6c7' },
  contrast: { match: '#5c4a00', active: '#00664f' },
  warm: { match: '#5a3f1c', active: '#7a4a22' },
};

/** How a theme looks. An own theme that is gone, for example after its settings were lost, looks like the first one. */
export function lookOf(id: ThemeId, ownThemes: OwnTheme[]): Look {
  const own = ownThemes.find((theme) => theme.id === id);
  if (own) {
    const { vars, terminal, find } = buildTheme(own);
    const colors = Object.entries(vars).map(([name, value]) => `--${name}:${value};`);
    const css = `:root[data-theme='${own.id}'] { color-scheme: ${own.tone}; ${colors.join('')} }`;
    return { id, tone: own.tone, terminal, minimumContrast: own.tone === 'light' ? 4.5 : 1, find, css };
  }
  const known = id in terminalThemes ? (id as BuiltInTheme) : 'night';
  return { id: known, tone: known === 'light' ? 'light' : 'dark', terminal: terminalThemes[known], minimumContrast: minimumContrast[known], find: findColors[known], css: '' };
}
