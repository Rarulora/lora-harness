import {
  canReopen,
  closeTab,
  deleteSession,
  focusTerminal,
  handoffSession,
  newSession,
  openSession,
  removeWorktree,
  renameSession,
  reopenTab,
  resumeTab,
  setArchived,
  showTab,
  watchSession,
} from './actions';
import { exportSession } from './export';
import { hidePane, paneTabs, toggleZoom, visibleTabs } from './layout';
import type { MenuItem } from './menu';
import type { SessionView } from '../shared/types';
import { findSession, store, t } from './store';

const common = ({ key, pinned, archived, worktree, live }: SessionView): MenuItem[] => [
  { label: t('session.rename'), run: () => void renameSession(key) },
  { label: t(pinned ? 'session.unpin' : 'session.pin'), run: () => void window.lora.setPinned(key, !pinned) },
  { label: t(archived ? 'session.unarchive' : 'session.archive'), run: () => void setArchived(key, !archived) },
  { label: t('session.openFolder'), run: () => void window.lora.openFolder(key) },
  { label: t('export.save'), run: () => void exportSession(key, 'file') },
  { label: t('export.copy'), run: () => void exportSession(key, 'clipboard') },
  ...(worktree ? [{ label: t('worktree.remove'), disabled: live, run: () => void removeWorktree(key) }] : []),
];

/** "Continue in …" for every other account that is signed in, with a separator after them. */
function handoffs(session: SessionView): (MenuItem | null)[] {
  const items = store.app.accounts
    .filter((account) => account.id !== session.accountId && account.signedIn)
    .map((account) => ({ label: t('handoff.menu', { account: account.name }), run: () => void handoffSession(session.key, account.id) }));
  return items.length ? [...items, null] : [];
}

/** The menu of a session in the list. */
export function sessionMenu(session: SessionView): (MenuItem | null)[] {
  const { key } = session;
  return [
    { label: t('session.open'), run: () => void openSession(key) },
    { label: t('session.openSide'), run: () => void openSession(key, 'beside') },
    ...(session.live && !session.tabId ? [{ label: t('watch.here'), run: () => watchSession(key) }] : []),
    null,
    ...common(session),
    null,
    ...handoffs(session),
    { label: t('session.delete'), danger: true, disabled: session.live, run: () => void deleteSession(key) },
  ];
}

/** The menu of a tab, both in the tab bar and on the title of its pane. */
export function tabMenu(tabId: string): (MenuItem | null)[] {
  const tab = store.tabs.get(tabId);
  if (!tab) return [];
  const { layout } = store;
  const session = findSession(tab.sessionKey);
  const panes = paneTabs(layout);
  const cwd = session?.cwd || tab.cwd;
  const beside = (side: 'right' | 'bottom') => () => void newSession({ accountId: tab.accountId, cwd, placement: { target: tabId, side } });
  const zoomed = layout.zoomed === tabId;
  const change = (next: typeof layout) => () => {
    store.layout = next;
    focusTerminal();
  };
  return [
    ...(tab.exited ? [{ label: t('tab.resume'), run: () => void resumeTab(tab) }] : []),
    { label: t(zoomed ? 'pane.unzoom' : 'pane.zoom'), disabled: panes.length < 2, run: change(toggleZoom(layout, tabId)) },
    panes.includes(tabId)
      ? { label: t('pane.hide'), disabled: panes.length < 2, run: change(hidePane(layout, tabId)) }
      : { label: t('session.openSide'), disabled: visibleTabs(layout).length === 0, run: () => showTab(tabId, 'beside') },
    null,
    { label: t('pane.newRight'), disabled: !panes.includes(tabId), run: beside('right') },
    { label: t('pane.newBelow'), disabled: !panes.includes(tabId), run: beside('bottom') },
    null,
    ...(session ? [...common(session), null, ...handoffs(session)] : []),
    { label: t('cmd.reopenTab'), disabled: !canReopen(), run: () => void reopenTab() },
    { label: t('tab.close'), run: () => void closeTab(tabId) },
  ];
}
