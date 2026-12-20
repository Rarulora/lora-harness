import { closeTab, focusTerminal, newSession, setCodeMode } from './actions';
import { toggleInbox } from './approvals';
import { openFind } from './commands';
import { openDayStrip } from './daystrip';
import { toggleMini } from './mini';
import { toggleTower } from './tower';
import { isDialogOpen, settingsDialog } from './dialogs';
import { type Side, activeTab, cycleTab, focusSide } from './layout';
import { togglePalette } from './palette';
import { focusSearch } from './sidebar';
import { store } from './store';
import { showAll, switchSplit } from './workspace';

const ARROWS: Record<string, Side> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom' };

/**
 * Found by its place, because many layouts need AltGr for "\\". A Turkish keyboard has the comma there, which opens
 * the settings, so the key next to the left Shift works too.
 */
const isBackslash = ({ code, key }: KeyboardEvent) => code === 'IntlBackslash' || (code === 'Backslash' && key !== ',');

/** Runs before the terminal sees the key, so these work while Claude Code has the keyboard. */
function onKeydown(event: KeyboardEvent): void {
  const side = ARROWS[event.key];
  if (!event.ctrlKey || event.metaKey || (event.altKey && !side)) return;
  const key = event.key.toLowerCase();
  let run: (() => void) | null = null;

  if (event.altKey) {
    run = () => {
      store.layout = focusSide(store.layout, side!);
      focusTerminal();
    };
  } else if (event.key === 'Tab') {
    run = () => {
      store.layout = cycleTab(store.layout, event.shiftKey ? -1 : 1);
      focusTerminal();
    };
  } else if (!event.shiftKey && key === 't') run = () => void newSession();
  else if (!event.shiftKey && key === 'k') run = togglePalette;
  else if (isBackslash(event)) run = event.shiftKey ? showAll : switchSplit;
  else if (event.shiftKey && key === 'm') run = () => setCodeMode(!store.app.settings.codeMode);
  else if (!event.shiftKey && key === ',') run = () => void settingsDialog();
  else if (event.shiftKey && key === 'f') run = focusSearch;
  else if (event.shiftKey && key === 'w') run = () => void closeTab(activeTab(store.layout) ?? '');
  else if (!event.shiftKey && key === 'f') run = openFind;
  else if (event.shiftKey && event.code === 'Space') run = toggleTower;
  else if (event.shiftKey && key === 'a') run = toggleInbox;
  else if (event.shiftKey && key === 'u') run = () => void toggleMini();
  else if (event.shiftKey && key === 'd') run = () => void openDayStrip();
  if (!run) return;

  event.preventDefault();
  event.stopPropagation();
  if (!isDialogOpen() || (key === 'k' && document.querySelector('dialog.palette'))) run();
}

export const mountShortcuts = (): void => addEventListener('keydown', onKeydown, true);
