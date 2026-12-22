import { SHORTCUT_IDS, comboOf } from '../shared/shortcuts';
import { actions } from './commands';
import { isDialogOpen } from './dialogs';
import { activeRecorder, keysFor } from './keys';

/** Runs before the terminal sees the key, so these work while Claude Code has the keyboard. */
function onKeydown(event: KeyboardEvent): void {
  const recorder = activeRecorder();
  if (recorder) {
    event.preventDefault();
    event.stopPropagation();
    return recorder(event);
  }
  const combo = comboOf(event);
  const id = combo && SHORTCUT_IDS.find((candidate) => keysFor(candidate) === combo);
  if (!id) return;
  event.preventDefault();
  event.stopPropagation();
  if (!isDialogOpen() || (id === 'palette' && document.querySelector('dialog.palette'))) actions[id]();
}

export const mountShortcuts = (): void => addEventListener('keydown', onKeydown, true);
