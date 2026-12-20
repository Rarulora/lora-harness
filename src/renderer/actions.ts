import type { OpenTabRequest } from '../shared/types';
import { addAccountDialog, confirmDialog, confirmOpenLive, newSessionDialog, promptDialog } from './dialogs';
import { activeTab, addTab, openBeside, removeTab, selectTab } from './layout';
import { type UiTab, findAccount, findSession, render, sessionTitle, store, t, tabTitle } from './store';
import { TerminalView } from './terminal-view';
import { toast } from './toast';

export const views = new Map<string, TerminalView>();

export const focusedTab = (): UiTab | undefined => store.tabs.get(activeTab(store.layout) ?? '');

/** Draws, then puts the keyboard into the focused terminal. */
export function focusTerminal(): void {
  render();
  setTimeout(() => views.get(activeTab(store.layout) ?? '')?.focus());
}

export function showTab(tabId: string, beside = false): void {
  store.layout = beside ? openBeside(store.layout, tabId) : selectTab(store.layout, tabId);
  focusTerminal();
}

/** The size the new terminal will have, measured in its place before Claude Code starts. */
function measure(view: TerminalView): { cols: number; rows: number } {
  const pane = document.querySelector<HTMLElement>('.pane.focused .pane-body') ?? document.querySelector<HTMLElement>('.pane-body');
  return view.attach(pane ?? document.getElementById('panes')!);
}

async function launch(
  request: Pick<OpenTabRequest, 'accountId' | 'kind' | 'sessionId' | 'cwd'>,
  { beside = false, reuse }: { beside?: boolean; reuse?: UiTab } = {},
): Promise<void> {
  const tabId = crypto.randomUUID();
  const { accountId, kind, sessionId } = request;
  const tab: UiTab = { id: tabId, accountId, kind, sessionKey: sessionId ? `${accountId}:${sessionId}` : null, exited: false, cwd: request.cwd };
  const before = store.layout;
  store.tabs.set(tabId, tab);
  views.set(
    tabId,
    new TerminalView(tabId, () => {
      if (activeTab(store.layout) === tabId) return;
      store.layout = selectTab(store.layout, tabId);
      render();
    }),
  );
  if (beside) store.layout = openBeside({ ...store.layout, tabs: [...store.layout.tabs, tabId] }, tabId);
  else if (reuse) {
    const swap = (id: string | null) => (id === reuse.id ? tabId : id);
    const { tabs, panes } = store.layout;
    store.layout = { ...store.layout, tabs: tabs.map((id) => swap(id)!), panes: [swap(panes[0]), swap(panes[1])] };
    dropTab(reuse.id);
  } else store.layout = addTab(store.layout, tabId);
  focusTerminal();
  await new Promise(requestAnimationFrame);

  const view = views.get(tabId);
  if (!view) return;
  const result = await window.lora.openTab({ ...request, tabId, ...measure(view) });
  if (!result.ok) {
    dropTab(tabId);
    store.layout = reuse ? removeTab(store.layout, tabId) : before;
    toast(t(`error.${result.error}`));
    render();
    return;
  }
  if (result.sessionId) tab.sessionKey = `${accountId}:${result.sessionId}`;
  focusTerminal();
}

/** Opens a session where it left off, or shows its tab when it is already open. */
export async function openSession(key: string, beside = false): Promise<void> {
  const session = findSession(key);
  if (!session) return;
  if (session.tabId && store.tabs.has(session.tabId)) return showTab(session.tabId, beside);
  const opening = [...store.tabs.values()].find((tab) => tab.sessionKey === key);
  if (opening && !opening.exited) return showTab(opening.id, beside);
  if (session.live && !(await confirmOpenLive(session))) return;
  await launch(
    { accountId: session.accountId, kind: 'session', sessionId: session.id },
    { beside, ...(opening && !beside && { reuse: opening }) },
  );
}

export async function newSession(accountId?: string): Promise<void> {
  if (!store.app.accounts.length) return addAccount();
  const current = focusedTab();
  const cwd = findSession(current?.sessionKey ?? null)?.cwd;
  const choice = await newSessionDialog({ accountId: accountId ?? current?.accountId, cwd });
  if (!choice) return;
  if (findAccount(choice.accountId)?.signedIn === false) return signIn(choice.accountId);
  await launch({ accountId: choice.accountId, kind: 'session', cwd: choice.cwd });
}

export const signIn = (accountId: string): Promise<void> => launch({ accountId, kind: 'login' });

export async function addAccount(): Promise<void> {
  const accountId = await addAccountDialog();
  if (accountId) await signIn(accountId);
}

export async function resumeTab(tab: UiTab): Promise<void> {
  if (tab.kind === 'login') return launch({ accountId: tab.accountId, kind: 'login' }, { reuse: tab });
  const session = findSession(tab.sessionKey);
  if (!session) {
    // It ended before its first message, so there is nothing to resume. Start again in the same folder.
    if (!tab.cwd) return toast(t('error.session-missing'));
    return launch({ accountId: tab.accountId, kind: 'session', cwd: tab.cwd }, { reuse: tab });
  }
  await launch({ accountId: session.accountId, kind: 'session', sessionId: session.id }, { reuse: tab });
}

function dropTab(tabId: string): void {
  views.get(tabId)?.dispose();
  views.delete(tabId);
  store.tabs.delete(tabId);
}

export async function closeTab(tabId: string): Promise<void> {
  const tab = store.tabs.get(tabId);
  if (!tab) return;
  if (!tab.exited && findSession(tab.sessionKey)?.status === 'running') {
    const title = tabTitle(tab);
    const sure = await confirmDialog(t('tab.closeRunningTitle'), t('tab.closeRunningBody', { title }), t('tab.closeRunningConfirm'));
    if (!sure) return;
  }
  store.layout = removeTab(store.layout, tabId);
  dropTab(tabId);
  focusTerminal();
  if (!tab.exited) await window.lora.closeTab(tabId);
}

export async function renameSession(key: string): Promise<void> {
  const title = await promptDialog(t('session.renameTitle'), t('session.name'), findSession(key)?.title ?? '');
  if (title) await window.lora.renameSession(key, title);
}

export async function deleteSession(key: string): Promise<void> {
  const title = sessionTitle(findSession(key));
  if (!(await confirmDialog(t('session.deleteTitle'), t('session.deleteBody', { title }), t('session.deleteConfirm')))) return;
  if (!(await window.lora.deleteSession(key))) return toast(t('session.deleteFailed'));
  for (const tab of [...store.tabs.values()]) if (tab.sessionKey === key) await closeTab(tab.id);
}

export async function renameAccount(id: string): Promise<void> {
  const name = await promptDialog(t('account.renameTitle'), t('account.name'), findAccount(id)?.name ?? '');
  if (name) await window.lora.renameAccount(id, name);
}

export async function removeAccount(id: string): Promise<void> {
  const account = findAccount(id);
  if (!account) return;
  const body = t('account.removeBody', { folder: account.configDir });
  if (!(await confirmDialog(t('account.removeTitle', { account: account.name }), body, t('account.removeConfirm')))) return;
  for (const tab of [...store.tabs.values()]) {
    if (tab.accountId !== id) continue;
    store.layout = removeTab(store.layout, tab.id);
    dropTab(tab.id);
  }
  await window.lora.removeAccount(id);
  render();
}
