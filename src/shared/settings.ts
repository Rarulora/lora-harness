import { SHORTCUTS, isCombo } from './shortcuts';
import { MAX_OWN_THEMES, cleanOwnTheme, isTheme } from './themes';
import type { AccentId, OwnTheme, PartChoice, Settings } from './types';

export const ACCENTS: AccentId[] = ['theme', 'mint', 'blue', 'amber', 'violet', 'coral', 'green'];

/** The parts of the sidebar and of the tool rail that can be moved and hidden. */
export const SIDEBAR_PARTS = ['accounts', 'pinned', 'folders', 'codeMode'] as const;
export const RAIL_PARTS = ['orchestra', 'inbox', 'tower', 'changes', 'dayStrip', 'activity', 'mini'] as const;
export type SidebarPart = (typeof SIDEBAR_PARTS)[number];
export type RailPart = (typeof RAIL_PARTS)[number];

export const defaultSettings: Settings = {
  language: 'en',
  remoteControl: true,
  codeMode: false,
  notifications: true,
  fontSize: 14,
  updateChecks: true,
  claudePath: '',
  theme: 'night',
  accent: 'theme',
  ownThemes: [],
  motion: 'showy',
  homeScene: true,
  workLight: true,
  density: 'normal',
  uiFont: 'mono',
  sidebar: 'left',
  sidebarHidden: false,
  statusBar: true,
  // The status bar shows the accounts, and the switch comes back by itself while Code Mode is on.
  sidebarParts: SIDEBAR_PARTS.map((id) => ({ id, visible: id !== 'accounts' && id !== 'codeMode' })),
  railParts: RAIL_PARTS.map((id) => ({ id, visible: true })),
  shortcuts: {},
  globalShortcut: '',
  closeToTray: false,
  continueMessage: '',
  welcomed: false,
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const oneOf = <T extends string>(...values: T[]) => (value: unknown): T | undefined => values.find((known) => known === value);
const flag = (value: unknown) => (typeof value === 'boolean' ? value : undefined);
const text = (limit: number) => (value: unknown) => (typeof value === 'string' ? value.slice(0, limit) : undefined);

/** Every known part exactly once: the saved ones in their order, then those a newer version has added. */
function parts(known: readonly string[], defaults: PartChoice[]) {
  return (value: unknown): PartChoice[] | undefined => {
    if (!Array.isArray(value)) return undefined;
    const chosen = new Map<string, PartChoice>();
    for (const item of value) {
      if (isRecord(item) && typeof item.id === 'string' && known.includes(item.id)) chosen.set(item.id, { id: item.id, visible: item.visible === true });
    }
    for (const part of defaults) if (!chosen.has(part.id)) chosen.set(part.id, part);
    // Without the folders the list would be empty.
    const folders = chosen.get('folders');
    if (folders) folders.visible = true;
    return [...chosen.values()];
  };
}

function shortcuts(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const known = Object.entries(value).filter(([id, keys]) => Object.hasOwn(SHORTCUTS, id) && typeof keys === 'string' && (keys === '' || isCombo(keys)));
  return Object.fromEntries(known) as Record<string, string>;
}

function ownThemes(value: unknown): OwnTheme[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const themes = new Map<string, OwnTheme>();
  for (const item of value) {
    const theme = cleanOwnTheme(item);
    if (theme) themes.set(theme.id, theme);
  }
  return [...themes.values()].slice(0, MAX_OWN_THEMES);
}

const readers: { [Name in keyof Settings]: (value: unknown) => Settings[Name] | undefined } = {
  language: oneOf('en', 'tr'),
  remoteControl: flag,
  codeMode: flag,
  notifications: flag,
  fontSize: (value) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(24, Math.max(9, Math.round(value))) : undefined),
  updateChecks: flag,
  claudePath: text(1_000),
  theme: (value) => (isTheme(value) ? value : undefined),
  accent: oneOf(...ACCENTS),
  ownThemes,
  motion: oneOf('showy', 'calm'),
  homeScene: flag,
  workLight: flag,
  density: oneOf('compact', 'normal', 'roomy'),
  uiFont: oneOf('mono', 'system'),
  sidebar: oneOf('left', 'right'),
  sidebarHidden: flag,
  statusBar: flag,
  sidebarParts: parts(SIDEBAR_PARTS, defaultSettings.sidebarParts),
  railParts: parts(RAIL_PARTS, defaultSettings.railParts),
  shortcuts,
  globalShortcut: (value) => (value === '' || (typeof value === 'string' && isCombo(value)) ? value : undefined),
  closeToTray: flag,
  continueMessage: text(500),
  welcomed: flag,
};

/** The settings in `input` that this version knows, each with a value it can use. Files and imports can hold anything. */
export function cleanSettings(input: unknown): Partial<Settings> {
  if (!isRecord(input)) return {};
  const entries = Object.entries(readers)
    .filter(([name]) => Object.hasOwn(input, name))
    .map(([name, read]) => [name, read(input[name])] as const)
    .filter(([, value]) => value !== undefined);
  return Object.fromEntries(entries) as Partial<Settings>;
}

/** What only makes sense on this computer stays out of an exported file. */
export function exportedSettings({ claudePath: _path, welcomed: _welcomed, ...rest }: Settings): Partial<Settings> {
  return rest;
}
