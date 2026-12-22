import type { MessageKey } from '../i18n';

/** Every action that can have a keyboard shortcut: the keys it starts with and its name. */
export const SHORTCUTS = {
  newSession: { keys: 'Ctrl+T', label: 'cmd.newSession' },
  palette: { keys: 'Ctrl+K', label: 'cmd.palette' },
  search: { keys: 'Ctrl+Shift+F', label: 'cmd.search' },
  find: { keys: 'Ctrl+F', label: 'cmd.find' },
  orchestra: { keys: 'Ctrl+Shift+O', label: 'cmd.orchestra' },
  inbox: { keys: 'Ctrl+Shift+A', label: 'cmd.inbox' },
  tower: { keys: 'Ctrl+Shift+Space', label: 'cmd.tower' },
  changes: { keys: 'Ctrl+Shift+G', label: 'cmd.changes' },
  dayStrip: { keys: 'Ctrl+Shift+D', label: 'cmd.dayStrip' },
  activity: { keys: 'Ctrl+Shift+Y', label: 'cmd.activity' },
  mini: { keys: 'Ctrl+Shift+U', label: 'cmd.mini' },
  toggleSidebar: { keys: 'Ctrl+Shift+B', label: 'cmd.toggleSidebar' },
  nextTab: { keys: 'Ctrl+Tab', label: 'cmd.nextTab' },
  previousTab: { keys: 'Ctrl+Shift+Tab', label: 'cmd.previousTab' },
  closeTab: { keys: 'Ctrl+Shift+W', label: 'cmd.closeTab' },
  reopenTab: { keys: 'Ctrl+Shift+T', label: 'cmd.reopenTab' },
  split: { keys: 'Ctrl+\\', label: 'cmd.split' },
  showAll: { keys: 'Ctrl+Shift+\\', label: 'cmd.showAll' },
  focusLeft: { keys: 'Ctrl+Alt+Left', label: 'cmd.focusLeft' },
  focusRight: { keys: 'Ctrl+Alt+Right', label: 'cmd.focusRight' },
  focusUp: { keys: 'Ctrl+Alt+Up', label: 'cmd.focusUp' },
  focusDown: { keys: 'Ctrl+Alt+Down', label: 'cmd.focusDown' },
  codeMode: { keys: 'Ctrl+Shift+M', label: 'cmd.codeMode' },
  motion: { keys: 'Ctrl+Shift+E', label: 'cmd.motion' },
  settings: { keys: 'Ctrl+,', label: 'cmd.settings' },
  shortcuts: { keys: 'F1', label: 'cmd.shortcuts' },
} as const satisfies Record<string, { keys: string; label: MessageKey }>;

export type ShortcutId = keyof typeof SHORTCUTS;
export const SHORTCUT_IDS = Object.keys(SHORTCUTS) as ShortcutId[];

/** Claude Code and the clipboard need these in the terminal. */
const RESERVED = new Set(['Ctrl+C', 'Ctrl+V', 'Ctrl+Shift+C', 'Ctrl+Shift+V']);
const COMBO = /^(Ctrl\+)?(Alt\+)?(Shift\+)?([^\s+]|F\d{1,2}|Space|Tab|Left|Right|Up|Down|Home|End|PageUp|PageDown|Insert|Delete)$/;

/** Plain letters belong to the terminal, so everything but a function key needs Ctrl or Alt. */
export const isCombo = (keys: string): boolean => COMBO.test(keys) && !RESERVED.has(keys) && /^(Ctrl\+|Alt\+|(Shift\+)?F\d)/.test(keys);

export const keysOf = (changed: Record<string, string>, id: ShortcutId): string => changed[id] ?? SHORTCUTS[id].keys;

const NAMES: Record<string, string> = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', ' ': 'Space' };

/** What a key press is called here, or null while only Ctrl, Alt or Shift is down. */
export function comboOf(event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): string | null {
  const { key, code } = event;
  if (event.metaKey || ['Control', 'Alt', 'Shift', 'AltGraph', 'Meta', 'Dead', 'Process', 'Unidentified'].includes(key)) return null;
  let name = NAMES[key] ?? key;
  if (code === 'Space') name = 'Space';
  // Found by its place, because many layouts need AltGr for "\\". A Turkish keyboard has the comma there, which is a
  // shortcut of its own, so the key next to the left Shift works too.
  else if (code === 'IntlBackslash' || (code === 'Backslash' && key !== ',')) name = '\\';
  // Shift and AltGr change what a digit or a letter key types.
  else if (/^Digit\d$/.test(code)) name = code.slice(5);
  else if (event.altKey && /^Key[A-Z]$/.test(code)) name = code.slice(3);
  else if (key.length === 1) name = key.replace(/[ıiİI]/, 'I').toUpperCase();
  return `${event.ctrlKey ? 'Ctrl+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${name}`;
}
