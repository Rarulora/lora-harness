import type { ThemeId } from './types';

export const THEMES: ThemeId[] = ['night', 'light', 'contrast', 'warm'];

export const isTheme = (value: unknown): value is ThemeId => THEMES.includes(value as ThemeId);

/** The colors of the window frame, which the system draws before the page has loaded. */
export const frameColors: Record<ThemeId, { background: string; symbols: string }> = {
  night: { background: '#0c0e0f', symbols: '#8b938f' },
  light: { background: '#f4f2ee', symbols: '#4f5754' },
  contrast: { background: '#000000', symbols: '#ffffff' },
  warm: { background: '#17120e', symbols: '#a8998a' },
};
