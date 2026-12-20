import type { OpenTabRequest } from '../shared/types';
import { addAccountDialog, confirmDialog, confirmOpenLive, newSessionDialog, promptDialog } from './dialogs';
import { type Placement, activeTab, place, removeTab, replaceTab, selectTab } from './layout';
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

export function showTab(tabId: string, placement: Placement = 'tab'): void {
  store.layout = place(store.layout, tabId, placement);
  focusTerminal();
}

/** The size the new terminal will have, measured in its place before Claude Code starts. */
function measure(view: TerminalView, tabId: string): { cols: number; rows: number } {
  const body = document.querySelector<HTMLElement>(`.pane[data-tab="${tabId}"] .pane-body`);
  // A tab without a visible pane gets its real size as soon as it is shown.
  return body?.clientWidth ? view.attach(body) : { cols: 120, rows: 30 };
}

async function launch(
  request: Pick<OpenTabRequest, 'accountId' | 'kind' | 'sessionId' | 'cwd'>,
  { placement = 'tab', reuse }: { placement?: Placement; reuse?: UiTab } = {},
): Promise<void> {
  const tabId = crypto.randomUUID();
  const { accountId, kind, sessionId } = request;
  const tab: UiTab = { id: tabId, accountId, kind, sessionKey: sessionId ? `${accountId}:${sessionId}` : null, exited: false, restored: false, cwd: request.cwd };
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
  if (reuse) {
    store.layout = replaceTab(store.layout, reuse.id, tabId);
    dropTab(reuse.id);
  } else store.layout = place(store.layout, tabId, placement);
  const placed = store.layout;
  focusTerminal();
  await new Promise(requestAnimationFrame);

  const view = views.get(tabId);
  if (!view) return;
  const result = await window.lora.openTab({ ...request, tabId, ...measure(view, tabId) });
  const closed = !store.tabs.has(tabId);
  if (!result.ok) {
    dropTab(tabId);
    if (reuse && !closed) {
      // The session is still there, so its tab comes back to where it was.
      store.tabs.set(reuse.id, reuse);
      store.layout = replaceTab(store.layout, tabId, reuse.id);
    } else store.layout = !reuse && store.layout === placed ? before : removeTab(store.layout, tabId);
    toast(t(`error.${result.error}`));
    render();
    return;
  }
  // Closed while Claude Code was starting. Without this it would keep running where nobody sees it.
  if (closed) return window.lora.closeTab(tabId);
  if (result.sessionId) tab.sessionKey = `${accountId}:${result.sessionId}`;
  focusTerminal();
}

/** Opens a session where it left off, or shows its tab when it is already open. */
export async function openSession(key: string, placement: Placement = 'tab'): Promise<void> {
  const session = findSession(key);
  if (!session) return;
  if (session.tabId && store.tabs.has(session.tabId)) return showTab(session.tabId, placement);
  const opening = [...store.tabs.values()].find((tab) => tab.sessionKey === key);
  if (opening && !opening.exited) return showTab(opening.id, placement);
  if (session.live && !(await confirmOpenLive(session))) return;
  if (opening && placement !== 'tab') store.layout = place(store.layout, opening.id, placement);
  await launch(
    { accountId: session.accountId, kind: 'session', sessionId: session.id },
    { placement, ...(opening && { reuse: opening }) },
  );
}

export interface NewSessionOptions {
  accountId?: string | undefined;
  cwd?: string | undefined;
  placement?: Placement;
}

export async function newSession({ accountId, cwd, placement = 'tab' }: NewSessionOptions = {}): Promise<void> {
  if (!store.app.accounts.length) return addAccount();
  const current = focusedTab();
  const folder = cwd ?? findSession(current?.sessionKey ?? null)?.cwd;
  const choice = await newSessionDialog({ accountId: accountId ?? current?.accountId, cwd: folder });
  if (!choice) return;
  if (findAccount(choice.accountId)?.signedIn === false) return signIn(choice.accountId);
  await launch({ accountId: choice.accountId, kind: 'session', cwd: choice.cwd }, { placement });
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
  // Right after a session ends here it can still look open, so only ask about tabs from an earlier run.
  if (tab.restored && session.live && !(await confirmOpenLive(session))) return;
  await launch({ accountId: session.accountId, kind: 'session', sessionId: session.id }, { reuse: tab });
}

/** Starts every tab that came back from the last run, except sessions that run in another window. */
export async function resumeAll(): Promise<void> {
  for (const tab of [...store.tabs.values()]) {
    if (tab.restored && !findSession(tab.sessionKey)?.live) await resumeTab(tab);
  }
}

/** Forgets tabs of the last run whose session is gone. */
export function dropMissingTabs(): void {
  for (const tab of [...store.tabs.values()]) {
    if (!tab.restored || (findSession(tab.sessionKey) && findAccount(tab.accountId))) continue;
    store.layout = removeTab(store.layout, tab.id);
    dropTab(tab.id);
  }
}

export function setCodeMode(codeMode: boolean): void {
  store.app.settings = { ...store.app.settings, codeMode };
  render();
  void window.lora.updateSettings({ codeMode });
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
  await window.lora.closeTab(tabId);
}

/**
 * Continues a session in another account, for example when this one has reached its limit. The conversation is
 * copied and the copy resumed in the same tab. The original stays in its own account.
 */
export async function handoffSession(key: string, accountId: string): Promise<void> {
  const session = findSession(key);
  const target = findAccount(accountId);
  if (!session || !target) return;
  const tab = [...store.tabs.values()].find((candidate) => candidate.sessionKey === key);
  if (session.live && (!tab || tab.exited)) return toast(t('error.session-live'));
  if (tab && !tab.exited && session.status === 'running') {
    const sure = await confirmDialog(t('handoff.confirmTitle'), t('handoff.confirmBody', { title: tabTitle(tab), account: target.name }), t('handoff.confirm'), false);
    if (!sure) return;
  }
  if (tab && !tab.exited) {
    tab.exited = true;
    render();
    await window.lora.closeTab(tab.id);
  }
  const result = await window.lora.handoff(key, accountId);
  if (!result.ok) return toast(t(`error.${result.error}`));
  const from = findAccount(session.accountId)?.name ?? '';
  await launch({ accountId, kind: 'session', sessionId: result.sessionId }, tab && store.tabs.has(tab.id) ? { reuse: tab } : {});
  toast(t('handoff.done', { account: target.name, from }));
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
