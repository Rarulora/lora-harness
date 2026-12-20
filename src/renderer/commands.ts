import { THEMES } from '../shared/themes';
import { addAccount, closeTab, focusedTab, handoffSession, newSession, resumeAll, setCodeMode, views } from './actions';
import { toggleInbox } from './approvals';
import { openDayStrip } from './daystrip';
import { settingsDialog, whatsNewDialog } from './dialogs';
import { activeTab } from './layout';
import { toggleMini } from './mini';
import { focusSearch } from './sidebar';
import { findSession, store, t } from './store';
import { chooseTheme, themeNames } from './theme';
import { toggleTower } from './tower';
import { showAll, switchSplit } from './workspace';

export interface Command {
  label: string;
  /** How to reach it without the palette, as the welcome screen writes it. Empty for none. */
  keys: string;
  run: () => void;
}

export const openFind = (): void => views.get(activeTab(store.layout) ?? '')?.openFind();

/** Everything the palette can run. Built when asked, so the labels follow the language and the open tabs. */
export function commands(): Command[] {
  const list: Command[] = [
    { label: t('cmd.newSession'), keys: 'Ctrl T', run: () => void newSession() },
    { label: t('cmd.tower'), keys: 'Ctrl Shift Space', run: toggleTower },
    { label: t('cmd.inbox'), keys: 'Ctrl Shift A', run: toggleInbox },
    { label: t('cmd.find'), keys: 'Ctrl F', run: openFind },
    { label: t('cmd.split'), keys: 'Ctrl \\', run: switchSplit },
    { label: t('cmd.showAll'), keys: 'Ctrl Shift \\', run: showAll },
    { label: t('cmd.mini'), keys: 'Ctrl Shift U', run: () => void toggleMini() },
    { label: t('cmd.dayStrip'), keys: 'Ctrl Shift D', run: () => void openDayStrip() },
    { label: t('cmd.codeMode'), keys: 'Ctrl Shift M', run: () => setCodeMode(!store.app.settings.codeMode) },
    { label: t('cmd.search'), keys: 'Ctrl Shift F', run: focusSearch },
    { label: t('cmd.closeTab'), keys: 'Ctrl Shift W', run: () => void closeTab(activeTab(store.layout) ?? '') },
    { label: t('cmd.settings'), keys: 'Ctrl ,', run: () => void settingsDialog() },
    { label: t('cmd.addAccount'), keys: '', run: () => void addAccount() },
    { label: t('cmd.whatsNew'), keys: '', run: () => void whatsNewDialog() },
  ];
  if ([...store.tabs.values()].some((tab) => tab.restored)) list.push({ label: t('cmd.resumeAll'), keys: '', run: () => void resumeAll() });
  const session = findSession(focusedTab()?.sessionKey ?? null);
  if (session) {
    for (const account of store.app.accounts) {
      if (account.id === session.accountId || !account.signedIn) continue;
      list.push({ label: t('handoff.menu', { account: account.name }), keys: '', run: () => void handoffSession(session.key, account.id) });
    }
  }
  for (const id of THEMES) list.push({ label: t('cmd.theme', { name: t(themeNames[id]) }), keys: '', run: () => chooseTheme(id) });
  return list;
}
