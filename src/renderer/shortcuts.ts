import { closeTab, focusTerminal, newSession, setCodeMode } from './actions';
import { isDialogOpen, settingsDialog } from './dialogs';
import { type Side, activeTab, cycleTab, focusSide } from './layout';
import { togglePalette } from './palette';
import { focusSearch } from './sidebar';
import { store } from './store';
import { showAll, switchSplit } from './workspace';

const ARROWS: Record<string, Side> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom' };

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
  else if (event.code === 'Backslash') run = event.shiftKey ? showAll : switchSplit;
  else if (event.shiftKey && key === 'm') run = () => setCodeMode(!store.app.settings.codeMode);
  else if (!event.shiftKey && key === ',') run = () => void settingsDialog();
  else if (event.shiftKey && key === 'f') run = focusSearch;
  else if (event.shiftKey && key === 'w') run = () => void closeTab(activeTab(store.layout) ?? '');
  if (!run) return;

  event.preventDefault();
  event.stopPropagation();
  if (!isDialogOpen() || (key === 'k' && document.querySelector('dialog.palette'))) run();
}

export const mountShortcuts = (): void => addEventListener('keydown', onKeydown, true);
