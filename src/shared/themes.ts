import type { BuiltInTheme, OwnTheme, ThemeId } from './types';

export const THEMES: BuiltInTheme[] = ['night', 'light', 'contrast', 'warm'];
export const MAX_OWN_THEMES = 24;
export const MAX_THEME_NAME = 40;

const OWN_ID = /^own-[a-z0-9]{4,32}$/;
export const isTheme = (value: unknown): value is ThemeId => THEMES.includes(value as BuiltInTheme) || (typeof value === 'string' && OWN_ID.test(value));

/** The settings of an own theme that are a number, and how far each of them goes. */
export const THEME_RANGES = { depth: 100, hue: 360, tint: 100, accentHue: 360, accentTint: 100, contrast: 100 } as const;
export type ThemeRange = keyof typeof THEME_RANGES;

/** An own theme from a file or the settings, or null when it is not one. */
export function cleanOwnTheme(value: unknown): OwnTheme | null {
  if (typeof value !== 'object' || value === null) return null;
  const input = value as Record<string, unknown>;
  const { id, tone } = input;
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, MAX_THEME_NAME) : '';
  if (typeof id !== 'string' || !OWN_ID.test(id) || !name || (tone !== 'dark' && tone !== 'light')) return null;
  const numbers: Partial<Record<ThemeRange, number>> = {};
  for (const [key, max] of Object.entries(THEME_RANGES) as [ThemeRange, number][]) {
    const number = input[key];
    if (typeof number !== 'number' || !Number.isFinite(number)) return null;
    numbers[key] = Math.round(Math.min(max, Math.max(0, number)));
  }
  return { id: id as OwnTheme['id'], name, tone, ...(numbers as Record<ThemeRange, number>) };
}

// ---- colors ----

/** Lightness 0-1, chroma 0-0.4 and hue in degrees, in OKLCH, where equal steps look equal. */
type Lch = [lightness: number, chroma: number, hue: number];
type Rgb = [number, number, number];

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

function linearRgb([lightness, chroma, hue]: Lch): Rgb {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** The nearest color a screen can show: the same lightness and hue with less chroma. */
function fit([lightness, chroma, hue]: Lch): Rgb {
  const light = clamp(lightness);
  const shows = (rgb: Rgb) => rgb.every((part) => part >= -0.0005 && part <= 1.0005);
  let low = 0;
  let high = chroma;
  if (shows(linearRgb([light, chroma, hue]))) low = chroma;
  else for (let step = 0; step < 12; step++) (shows(linearRgb([light, (low + high) / 2, hue])) ? (low = (low + high) / 2) : (high = (low + high) / 2));
  return linearRgb([light, low, hue]).map((part) => clamp(part)) as Rgb;
}

const luminance = ([red, green, blue]: Rgb) => 0.2126 * red + 0.7152 * green + 0.0722 * blue;

function contrastOf(first: Lch, second: Lch): number {
  const [low, high] = [luminance(fit(first)), luminance(fit(second))].sort((a, b) => a - b) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

function hex(color: Lch): string {
  const parts = fit(color).map((part) => Math.round(255 * (part <= 0.0031308 ? 12.92 * part : 1.055 * part ** (1 / 2.4) - 0.055)));
  return `#${parts.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

/** `color`, made lighter or darker until it can be read on `ground`. */
function readable([lightness, chroma, hue]: Lch, ground: Lch, ratio = 4.5): Lch {
  const step = ground[0] < 0.5 ? 0.01 : -0.01;
  let light = lightness;
  while (light > 0 && light < 1 && contrastOf([light, chroma, hue], ground) < ratio) light += step;
  return [clamp(light), chroma, hue];
}

/** Where the colors of a terminal lie on the color wheel. They keep their meaning, so they do not follow the theme. */
const HUES = { red: 25, green: 142, yellow: 85, blue: 255, magenta: 318, cyan: 195 };

/** Every color of the window and the terminal, worked out from the few things the user chose. */
export function buildTheme({ tone, depth, hue, tint, accentHue, accentTint, contrast }: OwnTheme) {
  const dark = tone === 'dark';
  const sign = dark ? 1 : -1;
  const base = dark ? 0.09 + depth * 0.0021 : 0.88 + depth * 0.00105;
  const groundTint = tint * 0.0005;
  const strength = 0.03 + accentTint * 0.0016;
  /** A step from the ground towards the text. */
  const surface = (step: number, extra = 0): Lch => [clamp(base + sign * step), groundTint + extra, hue];
  const words = (lightness: number): Lch => [lightness, groundTint * 0.6, hue];

  const ground = surface(0);
  const terminal: Lch = [clamp(base + 0.02), groundTint, hue];
  const raised: Lch = [clamp(base + (dark ? 0.055 : 0.04)), groundTint, hue];
  const active: Lch = [clamp(base + sign * 0.065), Math.min(0.05, strength * 0.35), accentHue];
  // It is the nearest to the text, so what can be read on it can be read everywhere.
  const read = (color: Lch, ratio = 4.6) => readable(color, active, ratio);

  const text = read(words(dark ? 0.78 + contrast * 0.0019 : 0.36 - contrast * 0.0018), 7);
  const muted = read(words(dark ? 0.6 + contrast * 0.0018 : 0.53 - contrast * 0.0014));
  const accent = read([dark ? 0.78 : 0.52, strength, accentHue]);
  const warn = read([dark ? 0.8 : 0.54, 0.12, 82]);
  const danger = read([dark ? 0.69 : 0.53, 0.16, 27]);
  const ink = (lightness: number): Lch => [lightness, 0.02, accentHue];
  const onAccent = contrastOf(ink(0.16), accent) > contrastOf(ink(0.995), accent) ? ink(0.16) : ink(0.995);

  const vars = {
    ground,
    terminal,
    raised,
    hover: surface(0.04),
    active,
    line: surface(0.09),
    text,
    muted,
    accent,
    warn,
    danger,
    track: surface(0.1),
    'track-strong': surface(0.14),
    'track-dash': surface(0.16),
    'scroll-hover': surface(0.24),
    'accent-soft': [dark ? 0.43 : 0.84, strength * 0.6, accentHue] as Lch,
    'accent-hover': [accent[0] + sign * 0.06, strength, accentHue] as Lch,
    'on-accent': onAccent,
    faint: read(words(dark ? 0.55 : 0.6), 3),
    'done-mark': surface(0.32),
    bright: words(dark ? 0.975 : 0.16),
    soft: read(words(dark ? 0.73 : 0.4), 5.5),
    border: surface(0.14),
    disabled: surface(0.34),
    'danger-line': [dark ? 0.4 : 0.8, 0.08, 27] as Lch,
    'warn-line': [dark ? 0.43 : 0.82, 0.07, 82] as Lch,
    plus: read([dark ? 0.77 : 0.52, 0.12, HUES.green]),
  } satisfies Record<string, Lch>;

  const onTerminal = (lightness: number, chroma: number, colorHue: number, ratio = 4.5) => hex(readable([lightness, chroma, colorHue], terminal, ratio));
  const color = (name: keyof typeof HUES) => onTerminal(dark ? 0.74 : 0.5, 0.12, HUES[name]);
  const bright = (name: keyof typeof HUES) => onTerminal(dark ? 0.83 : 0.56, 0.11, HUES[name], 3.5);
  return {
    vars: Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, hex(value)])) as Record<keyof typeof vars, string>,
    terminal: {
      background: hex(terminal),
      foreground: hex(text),
      cursor: hex(accent),
      cursorAccent: hex(terminal),
      selectionBackground: hex([dark ? 0.37 : 0.86, Math.min(0.07, strength), accentHue]),
      black: hex(dark ? surface(0.08) : words(0.3)),
      red: color('red'),
      green: color('green'),
      yellow: color('yellow'),
      blue: color('blue'),
      magenta: color('magenta'),
      cyan: color('cyan'),
      white: hex(words(dark ? 0.85 : 0.52)),
      brightBlack: onTerminal(dark ? 0.55 : 0.5, groundTint, hue, 3.5),
      brightRed: bright('red'),
      brightGreen: bright('green'),
      brightYellow: bright('yellow'),
      brightBlue: bright('blue'),
      brightMagenta: bright('magenta'),
      brightCyan: bright('cyan'),
      brightWhite: hex(vars.bright),
    },
    find: { match: hex([dark ? 0.38 : 0.9, 0.08, 90]), active: hex([dark ? 0.39 : 0.82, Math.max(0.07, strength * 0.6), accentHue]) },
  };
}

// ---- the window frame ----

export interface FrameColors {
  background: string;
  symbols: string;
}

/** The colors of the window frame, which the system draws before the page has loaded. */
const frameColors: Record<BuiltInTheme, FrameColors> = {
  night: { background: '#0c0e0f', symbols: '#8b938f' },
  light: { background: '#f4f2ee', symbols: '#4f5754' },
  contrast: { background: '#000000', symbols: '#ffffff' },
  warm: { background: '#17120e', symbols: '#a8998a' },
};

/** An own theme that is gone, for example after settings came from another computer, looks like the first one. */
export function frameOf(theme: ThemeId, ownThemes: OwnTheme[]): FrameColors {
  const own = ownThemes.find(({ id }) => id === theme);
  if (!own) return frameColors[theme as BuiltInTheme] ?? frameColors.night;
  const { ground, muted } = buildTheme(own).vars;
  return { background: ground, symbols: muted };
}
