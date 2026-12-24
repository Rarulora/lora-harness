import type { OpenTabRequest, SessionView } from '../shared/types';
import type { ChatView } from './chat-view';
import { addAccountDialog, askOpenLive, confirmDialog, newSessionDialog, promptDialog } from './dialogs';
import { type Placement, activeTab, place, removeTab, replaceTab, selectTab } from './layout';
import { type UiTab, changeSettings, findAccount, findSession, render, sessionTitle, store, t, tabTitle } from './store';
import { TerminalView } from './terminal-view';
import { toast } from './toast';

export const views = new Map<string, TerminalView>();
/** The conversations of the tabs that only watch. */
export const watches = new Map<string, ChatView>();

export const focusedTab = (): UiTab | undefined => store.tabs.get(activeTab(store.layout) ?? '');

/** Draws, then puts the keyboard into the focused terminal. */
export function focusTerminal(): void {
  render();
  setTimeout(() => {
    const id = activeTab(store.layout) ?? '';
    views.get(id)?.focus();
    watches.get(id)?.element.focus();
  });
}

/** A terminal comes to the front, so whatever covers the terminals goes away. */
export const onTerminal = new Set<() => void>();
const uncover = () => onTerminal.forEach((run) => run());

export function showTab(tabId: string, placement: Placement = 'tab'): void {
  uncover();
  store.layout = place(store.layout, tabId, placement);
  focusTerminal();
}

/** The size the new terminal will have, measured in its place before Claude Code starts. */
function measure(view: TerminalView, tabId: string): { cols: number; rows: number } {
  const body = document.querySelector<HTMLElement>(`.pane[data-tab="${tabId}"] .pane-body`);
  // A tab without a visible pane gets its real size as soon as it is shown.
  return body?.clientWidth ? view.attach(body) : { cols: 120, rows: 30 };
}

function addView(tabId: string): void {
  views.set(
    tabId,
    new TerminalView(tabId, () => {
      if (activeTab(store.layout) === tabId) return;
      store.layout = selectTab(store.layout, tabId);
      render();
    }),
  );
}

async function launch(
  request: Pick<OpenTabRequest, 'accountId' | 'kind' | 'sessionId' | 'cwd'>,
  { placement = 'tab', reuse }: { placement?: Placement; reuse?: UiTab } = {},
): Promise<void> {
  uncover();
  const tabId = crypto.randomUUID();
  const { accountId, kind, sessionId } = request;
  const tab: UiTab = { id: tabId, accountId, kind, sessionKey: sessionId ? `${accountId}:${sessionId}` : null, exited: false, restored: false, watching: false, cwd: request.cwd };
  const before = store.layout;
  store.tabs.set(tabId, tab);
  addView(tabId);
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
  if (session.tabId) return adopt(session, session.tabId, placement);
  const opening = [...store.tabs.values()].find((tab) => tab.sessionKey === key);
  if (opening && !opening.exited) return showTab(opening.id, placement);
  if (session.live) {
    if (opening?.watching) return showTab(opening.id, placement);
    const choice = await askOpenLive(session);
    if (choice === 'watch') return watchSession(key, placement);
    if (choice === null) return;
  }
  if (opening && placement !== 'tab') store.layout = place(store.layout, opening.id, placement);
  await launch(
    { accountId: session.accountId, kind: 'session', sessionId: session.id },
    { placement, ...(opening && { reuse: opening }) },
  );
}

/** Shows the conversation of a session that runs in another program. Nothing is started, and nothing can be written to it. */
export function watchSession(key: string, placement: Placement = 'tab'): void {
  const session = findSession(key);
  if (!session) return;
  let tab = [...store.tabs.values()].find((candidate) => candidate.sessionKey === key);
  if (!tab) {
    tab = { id: crypto.randomUUID(), accountId: session.accountId, kind: 'session', sessionKey: key, exited: true, restored: false, watching: true, cwd: session.cwd };
    store.tabs.set(tab.id, tab);
  } else if (tab.exited) {
    tab.restored = false;
    tab.watching = true;
    // What its own terminal showed last is older than the conversation.
    views.get(tab.id)?.dispose();
    views.delete(tab.id);
  }
  showTab(tab.id, placement);
}

/** The session runs without a terminal in this window, for an orchestra. It gets one that shows what it has written so far. */
async function adopt(session: SessionView, tabId: string, placement: Placement): Promise<void> {
  uncover();
  const { key, accountId, cwd } = session;
  // A tab from an earlier run may still stand for it.
  const old = [...store.tabs.values()].find((tab) => tab.sessionKey === key);
  store.tabs.set(tabId, { id: tabId, accountId, kind: 'session', sessionKey: key, exited: false, restored: false, watching: false, cwd });
  addView(tabId);
  if (old) {
    store.layout = replaceTab(store.layout, old.id, tabId);
    dropTab(old.id);
  }
  store.layout = place(store.layout, tabId, placement);
  focusTerminal();
  await new Promise(requestAnimationFrame);
  const view = views.get(tabId);
  if (!view) return;
  const { cols, rows } = measure(view, tabId);
  const written = await window.lora.adoptTab(tabId, cols, rows);
  if (written !== null) return view.write(written);
  store.layout = removeTab(store.layout, tabId);
  dropTab(tabId);
  render();
}

export interface NewSessionOptions {
  accountId?: string | undefined;
  cwd?: string | undefined;
  placement?: Placement;
}

export async function newSession({ accountId, cwd, placement = 'tab' }: NewSessionOptions = {}): Promise<void> {
  if (!store.app.accounts.length) return addAccount();
  const current = focusedTab();
  const folder = cwd ?? findSession(current?.sessionKey ?? null)?.project;
  const choice = await newSessionDialog({ accountId: accountId ?? current?.accountId, cwd: folder });
  if (!choice) return;
  if (findAccount(choice.accountId)?.signedIn === false) return signIn(choice.accountId);
  let { cwd: start } = choice;
  if (choice.branch) {
    toast(t('worktree.making'));
    const made = await window.lora.addWorktree(start, choice.branch);
    if (!made.ok) return toast(worktreeProblem(made.reason));
    start = made.cwd;
  }
  await launch({ accountId: choice.accountId, kind: 'session', cwd: start }, { placement });
}

function worktreeProblem(reason: string): string {
  if (reason === 'git-missing' || reason === 'not-repo') return t(`error.${reason}`);
  if (reason === 'branch-name') return t('worktree.badName');
  if (reason === 'open') return t('worktree.open');
  return t('worktree.failed', { reason });
}

/** Removes the folder of a worktree. Its branch and the conversations stay. */
export async function removeWorktree(key: string): Promise<void> {
  const session = findSession(key);
  if (!session) return;
  if (!(await confirmDialog(t('worktree.removeTitle'), t('worktree.removeBody', { folder: session.cwd }), t('worktree.removeConfirm')))) return;
  const reason = await window.lora.removeWorktree(key);
  toast(reason === null ? t('worktree.removed') : worktreeProblem(reason));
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
  if ((tab.restored || tab.watching) && session.live) {
    const choice = await askOpenLive(session, !tab.watching);
    if (choice === 'watch') return watchSession(session.key);
    if (choice === null) return;
  }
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
    if (!(tab.restored || tab.watching) || (findSession(tab.sessionKey) && findAccount(tab.accountId))) continue;
    store.layout = removeTab(store.layout, tab.id);
    dropTab(tab.id);
  }
}

export function setCodeMode(codeMode: boolean): void {
  void changeSettings({ codeMode });
}

/** The sessions of closed tabs, the last one at the end. */
const closed: string[] = [];
const MAX_CLOSED = 20;

export const canReopen = (): boolean => closed.some((key) => findSession(key));

export async function reopenTab(): Promise<void> {
  for (let key = closed.pop(); key !== undefined; key = closed.pop()) {
    if (findSession(key) && ![...store.tabs.values()].some((tab) => tab.sessionKey === key)) return openSession(key);
  }
  toast(t('tab.nothingClosed'));
}

/** Out of the list, with a way back for a slip of the mouse. */
export async function setArchived(key: string, archived: boolean): Promise<void> {
  await window.lora.setArchived(key, archived);
  if (archived) toast(t('session.archivedToast', { title: sessionTitle(findSession(key)) }), { label: t('common.undo'), run: () => void window.lora.setArchived(key, false) });
}

export async function planContinue(tabId: string, on: boolean): Promise<void> {
  // The limit has reset in the meantime, so there is nothing to wait for.
  if (!(await window.lora.planContinue(tabId, on))) toast(t('continue.notNeeded'));
}

function dropTab(tabId: string): void {
  views.get(tabId)?.dispose();
  views.delete(tabId);
  watches.get(tabId)?.dispose();
  watches.delete(tabId);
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
  if (tab.sessionKey) {
    closed.push(tab.sessionKey);
    if (closed.length > MAX_CLOSED) closed.shift();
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
