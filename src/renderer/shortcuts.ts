import { closeTab, focusTerminal, newSession } from './actions';
import { isDialogOpen, settingsDialog } from './dialogs';
import { activeTab, cycleTab } from './layout';
import { togglePalette } from './palette';
import { focusSearch } from './sidebar';
import { store } from './store';
import { switchSplit } from './workspace';

/** Runs before the terminal sees the key, so these work while Claude Code has the keyboard. */
function onKeydown(event: KeyboardEvent): void {
  if (!event.ctrlKey || event.altKey || event.metaKey) return;
  const key = event.key.toLowerCase();
  let run: (() => void) | null = null;

  if (event.key === 'Tab') {
    run = () => {
      store.layout = cycleTab(store.layout, event.shiftKey ? -1 : 1);
      focusTerminal();
    };
  } else if (!event.shiftKey && key === 't') run = () => void newSession();
  else if (!event.shiftKey && key === 'k') run = togglePalette;
  else if (!event.shiftKey && event.code === 'Backslash') run = switchSplit;
  else if (!event.shiftKey && key === ',') run = () => void settingsDialog();
  else if (event.shiftKey && key === 'f') run = focusSearch;
  else if (event.shiftKey && key === 'w') run = () => void closeTab(activeTab(store.layout) ?? '');
  if (!run) return;

  event.preventDefault();
  event.stopPropagation();
  if (!isDialogOpen() || (key === 'k' && document.querySelector('dialog.palette'))) run();
}

export const mountShortcuts = (): void => addEventListener('keydown', onKeydown, true);
