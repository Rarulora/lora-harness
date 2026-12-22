import { SHORTCUTS, SHORTCUT_IDS, type ShortcutId } from '../shared/shortcuts';
import { openActivity } from './activity';
import { addAccount, closeTab, focusTerminal, focusedTab, handoffSession, newSession, reopenTab, resumeAll, setCodeMode, views } from './actions';
import { toggleInbox } from './approvals';
import { openDayStrip } from './daystrip';
import { whatsNewDialog } from './dialogs';
import { exportSession } from './export';
import { openGuide } from './guide';
import { keysFor, spaced } from './keys';
import { type Side, activeTab, cycleTab, focusSide } from './layout';
import { toggleMini } from './mini';
import { closeOrchestra, toggleOrchestra } from './orchestra';
import { togglePalette } from './palette';
import { togglePanel, toggleSidebar } from './panels';
import { settingsDialog } from './settings';
import { focusSearch } from './sidebar';
import { changeSettings, findSession, store, t } from './store';
import { allThemes, chooseTheme } from './theme';
import { openThemeStudio } from './theme-studio';
import { toast } from './toast';
import { toggleTower } from './tower';
import { showAll, switchSplit } from './workspace';

const toSide = (side: Side) => () => {
  store.layout = focusSide(store.layout, side);
  focusTerminal();
};
const cycle = (step: 1 | -1) => () => {
  store.layout = cycleTab(store.layout, step);
  focusTerminal();
};

function switchMotion(): void {
  const motion = store.app.settings.motion === 'showy' ? 'calm' : 'showy';
  void changeSettings({ motion });
  toast(t(motion === 'showy' ? 'motion.nowShowy' : 'motion.nowCalm'));
}

const all: Record<ShortcutId, () => void> = {
  newSession: () => void newSession(),
  palette: () => togglePalette(),
  search: () => focusSearch(),
  find: () => views.get(activeTab(store.layout) ?? '')?.openFind(),
  orchestra: () => toggleOrchestra(),
  inbox: () => toggleInbox(),
  tower: () => toggleTower(),
  changes: () => togglePanel('changes'),
  dayStrip: () => void openDayStrip(),
  activity: () => void openActivity(),
  mini: () => void toggleMini(),
  toggleSidebar: () => toggleSidebar(),
  nextTab: cycle(1),
  previousTab: cycle(-1),
  closeTab: () => void closeTab(activeTab(store.layout) ?? ''),
  reopenTab: () => void reopenTab(),
  split: () => switchSplit(),
  showAll: () => showAll(),
  focusLeft: toSide('left'),
  focusRight: toSide('right'),
  focusUp: toSide('top'),
  focusDown: toSide('bottom'),
  codeMode: () => setCodeMode(!store.app.settings.codeMode),
  motion: () => switchMotion(),
  settings: () => void settingsDialog(),
  shortcuts: () => void settingsDialog('shortcuts'),
};

/** These make sense above the orchestra. The others are about what it covers, so it closes first. */
const ANYWHERE = new Set<ShortcutId>(['orchestra', 'palette', 'inbox', 'dayStrip', 'activity', 'mini', 'motion', 'settings', 'shortcuts']);

/** What each command does. The keyboard, the palette, the buttons and the settings all go by this list. */
export const actions = Object.fromEntries(
  SHORTCUT_IDS.map((id) => [
    id,
    () => {
      if (!ANYWHERE.has(id)) closeOrchestra();
      all[id]();
    },
  ]),
) as Record<ShortcutId, () => void>;

export interface Command {
  label: string;
  /** How to reach it without the palette. Empty for none. */
  keys: string;
  run: () => void;
}

/** Everything the palette can run. Built when asked, so the labels follow the language and the open tabs. */
export function commands(): Command[] {
  const list: Command[] = SHORTCUT_IDS.filter((id) => id !== 'palette').map((id) => ({
    label: t(SHORTCUTS[id].label),
    keys: spaced(keysFor(id)),
    run: actions[id],
  }));
  const add = (label: string, run: () => void) => list.push({ label, keys: '', run });
  add(t('cmd.addAccount'), () => void addAccount());
  add(t('cmd.whatsNew'), () => void whatsNewDialog());
  add(t('guide.open'), () => void openGuide());
  if ([...store.tabs.values()].some((tab) => tab.restored)) add(t('cmd.resumeAll'), () => void resumeAll());
  const session = findSession(focusedTab()?.sessionKey ?? null);
  if (session) {
    add(t('export.save'), () => void exportSession(session.key, 'file'));
    add(t('export.copy'), () => void exportSession(session.key, 'clipboard'));
    for (const account of store.app.accounts) {
      if (account.id === session.accountId || !account.signedIn) continue;
      add(t('handoff.menu', { account: account.name }), () => void handoffSession(session.key, account.id));
    }
  }
  add(t('studio.create'), () => void openThemeStudio());
  for (const { id, name } of allThemes()) add(t('cmd.theme', { name }), () => chooseTheme(id));
  return list;
}
