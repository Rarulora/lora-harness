import { folderName, matchesWords } from '../shared/text';
import type { AccountView, SearchHit, SessionView } from '../shared/types';
import { accountLabel, accountTag } from './account-label';
import { addAccount, focusedTab, newSession, openSession, removeAccount, renameAccount, setCodeMode, signIn } from './actions';
import { settingsDialog } from './dialogs';
import { h } from './dom';
import { beginDrag } from './drag';
import { ago } from './format';
import { limitBars } from './limit-bars';
import { type MenuItem, openMenu } from './menu';
import { sessionMenu } from './session-menu';
import { statusMark } from './status';
import { accountColor, findAccount, findSession, inMode, onRender, preferences, render, sessionTitle, store, t } from './store';
import { updateBar } from './update-bar';

const FOLDER_PREVIEW = 5;
const SEARCH_DELAY_MS = 250;

const collapsed = new Set(preferences.get<string[]>('collapsed', []));
const expanded = new Set<string>();
let showArchived = false;
/** Only the sessions of this account are listed. Null lists all of them. */
let onlyAccount: string | null = null;
let query = '';
let hits = new Map<string, string>();
let searching = false;
let searchTimer = 0;
let pointerDown = false;

const root = document.getElementById('sidebar')!;
/** The accounts stay in view while the folders scroll. */
const accountList = h('div', { className: 'accounts' });
const folderList = h('div', { className: 'folders' });
const list = h('nav', { id: 'sessions' }, accountList, folderList);
const footer = h('footer');
const news = h('div', { id: 'update' });
const modeSwitch = h('button', { id: 'code-mode', role: 'switch', onClick: () => setCodeMode(!store.app.settings.codeMode) });
const newButton = h('button', { className: 'new-session', onClick: () => void newSession() });
const search = h('input', {
  type: 'search',
  id: 'search',
  spellcheck: false,
  onInput: () => setQuery(search.value),
  onKeydown: (event: KeyboardEvent) => {
    if (event.key === 'Escape' && search.value) {
      event.stopPropagation();
      search.value = '';
      setQuery('');
    }
    if (event.key === 'ArrowDown') list.querySelector<HTMLElement>('.session-open')?.focus();
  },
});

function setQuery(value: string): void {
  query = value.trim();
  hits = new Map();
  clearTimeout(searchTimer);
  searching = query.length > 1;
  if (searching) searchTimer = window.setTimeout(() => void searchInside(query), SEARCH_DELAY_MS);
  folderList.scrollTop = 0;
  render();
}

async function searchInside(wanted: string): Promise<void> {
  const found: SearchHit[] = await window.lora.searchSessions(wanted);
  if (wanted !== query) return;
  hits = new Map(found.map((hit) => [hit.key, hit.snippet]));
  searching = false;
  render();
}

function toggle(id: string): void {
  if (!collapsed.delete(id)) collapsed.add(id);
  preferences.set('collapsed', [...collapsed]);
  render();
}

const listed = (session: SessionView): boolean => inMode(session) && (onlyAccount === null || session.accountId === onlyAccount);

function visibleSessions(): SessionView[] {
  const sessions = store.app.sessions.filter(listed).sort((a, b) => b.lastActivity - a.lastActivity);
  if (!query) return sessions.filter((session) => showArchived || !session.archived);
  return sessions.filter(
    (session) => hits.has(session.key) || matchesWords(query, [session.title, session.cwd, session.branch, findAccount(session.accountId)?.name ?? '']),
  );
}

function accountMenu(account: AccountView): (MenuItem | null)[] {
  return [
    { label: t('account.newSession'), disabled: !account.signedIn, run: () => void newSession({ accountId: account.id }) },
    { label: t('account.refresh'), disabled: !account.signedIn, run: () => void window.lora.refreshLimits(account.id) },
    null,
    { label: t(account.signedIn ? 'account.signInAgain' : 'account.signIn'), run: () => void signIn(account.id) },
    { label: t('account.rename'), run: () => void renameAccount(account.id) },
    null,
    { label: t('account.remove'), danger: true, run: () => void removeAccount(account.id) },
  ];
}

function sessionRow(session: SessionView, now: number, withFolder = false): HTMLElement {
  const title = sessionTitle(session);
  const snippet = hits.get(session.key);
  const details = [
    accountTag(session.accountId),
    h('span', { className: `state ${session.status}` }, t(`session.${session.status}`)),
    h('span', { className: 'branch' }, session.branch ?? t('session.noBranch')),
    withFolder && h('span', { className: 'in-folder' }, folderName(session.cwd)),
    session.archived && h('span', {}, t('session.archived')),
  ];
  return h(
    'div',
    {
      className: `session${session.key === focusedTab()?.sessionKey ? ' active' : ''}${session.unread ? ' unread' : ''}`,
      data: { key: session.key },
    },
    h(
      'button',
      { className: 'session-open', data: { action: 'open', focus: session.key }, title: `${title}\n${session.cwd}` },
      statusMark(session),
      h('span', { className: 'title' }, title),
      h('time', {}, ago(session.lastActivity, now, store.app.settings.language)),
      h('span', { className: 'details' }, ...details),
      snippet && h('span', { className: 'snippet' }, snippet),
    ),
    h('button', { className: 'more', data: { action: 'session-menu' }, 'aria-label': t('session.menu'), title: t('session.menu') }, '⋯'),
  );
}

/** The same folder can be written with other slashes or letter case in another account. */
const folderId = (cwd: string) => cwd.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();

function folderGroup(id: string, cwd: string, sessions: SessionView[], now: number): HTMLElement {
  const open = Boolean(query) || !collapsed.has(id);
  const all = Boolean(query) || expanded.has(id);
  const shown = all ? sessions : sessions.slice(0, FOLDER_PREVIEW);
  const hidden = sessions.length - shown.length;
  const newLabel = t('sidebar.newInFolder', { folder: folderName(cwd) });
  return h(
    'section',
    { className: 'folder' },
    h(
      'div',
      { className: 'folder-row' },
      h(
        'button',
        { className: 'folder-head', data: { action: 'toggle', id, focus: id }, 'aria-expanded': String(open), title: cwd },
        h('span', { className: 'chevron' }, open ? '▾' : '▸'),
        h('span', { className: 'folder-name' }, folderName(cwd)),
        h('span', { className: 'count' }, String(sessions.length)),
      ),
      h('button', { className: 'more', data: { action: 'new-here', cwd }, 'aria-label': newLabel, title: newLabel }, '+'),
    ),
    ...(open ? shown.map((session) => sessionRow(session, now)) : []),
    open &&
      !query &&
      sessions.length > FOLDER_PREVIEW &&
      h(
        'button',
        { className: 'show-more', data: { action: 'expand', id, focus: `more:${id}` } },
        hidden ? t('sidebar.showMore', { count: hidden }) : t('sidebar.showLess'),
      ),
  );
}

function accountRow(account: AccountView, now: number): HTMLElement {
  const only = onlyAccount === account.id;
  return h(
    'section',
    { className: `account${onlyAccount !== null && !only ? ' aside' : ''}`, data: { account: account.id }, style: `--tag:${accountColor(account.id)}` },
    h(
      'div',
      { className: 'account-head' },
      h(
        'button',
        { className: 'account-name', data: { action: 'only-account', focus: account.id }, 'aria-pressed': String(only), title: t('account.only') },
        accountLabel(account),
      ),
      h('button', { className: 'more', data: { action: 'account-menu' }, 'aria-label': t('account.menu'), title: t('account.menu') }, '⋯'),
    ),
    account.signedIn
      ? limitBars(account, now)
      : h(
          'div',
          { className: 'signed-out' },
          h('span', { className: 'dim' }, t('account.notSignedIn')),
          h('button', { data: { action: 'sign-in' } }, t('account.signIn')),
        ),
  );
}

/** The folders of all accounts in one list, the most recently used first. */
function folderGroups(sessions: SessionView[], now: number): HTMLElement[] {
  const pinned = query ? [] : sessions.filter((session) => session.pinned);
  const folders = new Map<string, { cwd: string; sessions: SessionView[] }>();
  for (const session of sessions) {
    if (pinned.includes(session)) continue;
    const id = folderId(session.cwd);
    const folder = folders.get(id) ?? { cwd: session.cwd, sessions: [] };
    folder.sessions.push(session);
    folders.set(id, folder);
  }
  const groups = [...folders].map(([id, folder]) => folderGroup(id, folder.cwd, folder.sessions, now));
  if (!pinned.length) return groups;
  const head = h('div', { className: 'folder-head' }, h('span', { className: 'chevron' }, '★'), h('span', { className: 'folder-name' }, t('sidebar.pinned')));
  return [h('section', { className: 'folder' }, head, ...pinned.map((session) => sessionRow(session, now, true))), ...groups];
}

/** Replaces the content only when it changed, which keeps the scroll position, hover and focus. */
function update(target: HTMLElement, content: HTMLElement): void {
  if (content.innerHTML === drawn.get(target)) return;
  drawn.set(target, content.innerHTML);
  const focused = target.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.focus : undefined;
  target.replaceChildren(...content.childNodes);
  if (focused) target.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}
const drawn = new Map<HTMLElement, string>();

function draw(): void {
  // Replacing the rows under a pressed pointer would swallow the click.
  if (pointerDown) return;
  const { accounts } = store.app;
  const now = Date.now();
  const { codeMode } = store.app.settings;
  if (!findAccount(onlyAccount ?? '')) onlyAccount = null;
  const sessions = visibleSessions();

  const content = h('div');
  if (!accounts.length) content.append(h('p', { className: 'empty' }, t('sidebar.noAccounts')));
  if (query && searching) content.append(h('p', { className: 'empty' }, t('sidebar.searching')));
  else if (query && !sessions.length) content.append(h('p', { className: 'empty' }, t('sidebar.noMatches', { query })));
  else if (!sessions.length && accounts.length) {
    content.append(h('p', { className: 'empty' }, t(store.app.indexing ? 'sidebar.indexing' : codeMode ? 'sidebar.noCodeSessions' : 'sidebar.noSessions')));
  }
  content.append(...folderGroups(sessions, now));

  accountList.hidden = Boolean(query) || !accounts.length;
  update(accountList, h('div', {}, ...accounts.map((account) => accountRow(account, now))));
  update(folderList, content);

  newButton.replaceChildren(h('span', { className: 'plus' }, '+'), h('span', {}, t('sidebar.newSession')), h('kbd', {}, 'Ctrl T'));
  modeSwitch.replaceChildren(h('span', { className: 'switch' }), h('span', {}, t('sidebar.codeMode')));
  modeSwitch.setAttribute('aria-checked', String(codeMode));
  modeSwitch.title = t('settings.codeModeHint');
  news.replaceChildren(...updateBar());
  search.placeholder = t('sidebar.search');
  search.setAttribute('aria-label', t('sidebar.search'));
  const archived = store.app.sessions.filter((session) => session.archived && listed(session)).length;
  footer.replaceChildren(
    h('button', { onClick: () => void addAccount() }, `+ ${t('sidebar.addAccount')}`),
    h('button', { onClick: () => void settingsDialog() }, t('sidebar.settings')),
  );
  if (archived || showArchived) {
    footer.prepend(
      h(
        'button',
        {
          onClick: () => {
            showArchived = !showArchived;
            render();
          },
        },
        t(showArchived ? 'sidebar.hideArchived' : 'sidebar.showArchived', { count: archived }),
      ),
    );
  }
}

function onClick(event: MouseEvent): void {
  const target = (event.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!target) return;
  const session = findSession(target.closest<HTMLElement>('[data-key]')?.dataset.key ?? null);
  const account = findAccount(target.closest<HTMLElement>('[data-account]')?.dataset.account ?? '');
  const { left, bottom } = target.getBoundingClientRect();
  switch (target.dataset.action) {
    case 'open':
      if (session) void openSession(session.key, event.ctrlKey ? 'beside' : 'tab');
      break;
    case 'session-menu':
      if (session) openMenu(left, bottom + 2, sessionMenu(session));
      break;
    case 'account-menu':
      if (account) openMenu(left, bottom + 2, accountMenu(account));
      break;
    case 'sign-in':
      if (account) void signIn(account.id);
      break;
    case 'toggle':
      toggle(target.dataset.id!);
      break;
    case 'only-account':
      onlyAccount = account && onlyAccount !== account.id ? account.id : null;
      render();
      break;
    case 'new-here':
      void newSession({ accountId: onlyAccount ?? undefined, cwd: target.dataset.cwd });
      break;
    case 'expand':
      if (!expanded.delete(target.dataset.id!)) expanded.add(target.dataset.id!);
      render();
      break;
  }
}

function onContextMenu(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  const session = findSession(target.closest<HTMLElement>('[data-key]')?.dataset.key ?? null);
  const account = target.closest('.account-head') && findAccount(target.closest<HTMLElement>('[data-account]')?.dataset.account ?? '');
  if (session) openMenu(event.clientX, event.clientY, sessionMenu(session));
  else if (account) openMenu(event.clientX, event.clientY, accountMenu(account));
}

function moveFocus(event: KeyboardEvent): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const stops = [...list.querySelectorAll<HTMLElement>('[data-focus]')];
  const index = stops.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  event.preventDefault();
  if (event.key === 'ArrowUp' && index === 0) search.focus();
  else stops[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
}

export const focusSearch = (): void => {
  search.focus();
  search.select();
};

export function mountSidebar(): void {
  root.append(h('div', { className: 'brand' }, h('span', { className: 'prompt' }, '›_'), 'lora harness'), modeSwitch, newButton, search, list, news, footer);
  list.addEventListener('click', onClick);
  list.addEventListener('contextmenu', onContextMenu);
  list.addEventListener('keydown', moveFocus);
  list.addEventListener('pointerdown', (event) => {
    pointerDown = true;
    const row = (event.target as HTMLElement).closest('.session-open')?.closest<HTMLElement>('[data-key]');
    const session = findSession(row?.dataset.key ?? null);
    if (session) beginDrag(event, { sessionKey: session.key }, sessionTitle(session), list);
  });
  addEventListener('pointerup', () => {
    if (!pointerDown) return;
    // The click event comes right after this one.
    setTimeout(() => {
      pointerDown = false;
      render();
    });
  });
  addEventListener('pointercancel', () => (pointerDown = false));
  setInterval(render, 30_000);
  onRender(draw);

  const resizer = document.getElementById('sidebar-resizer')!;
  const setWidth = (width: number) => document.body.style.setProperty('--sidebar', `${Math.min(560, Math.max(220, width))}px`);
  setWidth(preferences.get('sidebarWidth', 312));
  resizer.addEventListener('pointerdown', (event) => {
    resizer.setPointerCapture(event.pointerId);
    const move = (moved: PointerEvent) => setWidth(moved.clientX);
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener(
      'pointerup',
      (up) => {
        resizer.removeEventListener('pointermove', move);
        preferences.set('sidebarWidth', up.clientX);
      },
      { once: true },
    );
  });
}
