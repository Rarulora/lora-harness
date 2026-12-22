import { type ShortcutId, keysOf } from '../shared/shortcuts';
import { store } from './store';

/** The keys of a command as the user has set them. Empty for none. */
export const keysFor = (id: ShortcutId): string => keysOf(store.app.settings.shortcuts, id);

/** "Ctrl T", the way the lists write it. */
export const spaced = (keys: string): string => keys.split('+').join(' ');

/** A tooltip with the keys behind it, when there are any. */
export const withKeys = (label: string, id: ShortcutId): string => (keysFor(id) ? `${label} (${keysFor(id)})` : label);

type Recorder = (event: KeyboardEvent) => void;
let recorder: Recorder | null = null;

/** While set, every key press goes here and to nothing else. */
export const recordKeys = (next: Recorder | null): void => void (recorder = next);
export const activeRecorder = (): Recorder | null => recorder;
