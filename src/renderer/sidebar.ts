import { folderName, matchesWords } from '../shared/text';
import type { AccountView, SearchHit, SessionView } from '../shared/types';
import {
  addAccount,
  deleteSession,
  focusedTab,
  newSession,
  openSession,
  removeAccount,
  renameAccount,
  renameSession,
  signIn,
} from './actions';
import { settingsDialog } from './dialogs';
import { h } from './dom';
import { ago } from './format';
import { limitBars } from './limit-bars';
import { type MenuItem, openMenu } from './menu';
import { statusMark } from './status';
import { findAccount, findSession, onRender, preferences, render, sessionTitle, store, t } from './store';

const FOLDER_PREVIEW = 5;
const SEARCH_DELAY_MS = 250;

const collapsed = new Set(preferences.get<string[]>('collapsed', []));
const expanded = new Set<string>();
let showArchived = false;
let query = '';
let hits = new Map<string, string>();
let searching = false;
let searchTimer = 0;
let pointerDown = false;
let drawn = '';

const root = document.getElementById('sidebar')!;
const list = h('nav', { id: 'sessions' });
const footer = h('footer');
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
  list.scrollTop = 0;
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

function visibleSessions(): SessionView[] {
  if (!query) return store.app.sessions.filter((session) => showArchived || !session.archived);
  return store.app.sessions.filter(
    (session) => hits.has(session.key) || matchesWords(query, [session.title, session.cwd, session.branch, findAccount(session.accountId)?.name ?? '']),
  );
}

function sessionMenu(session: SessionView): (MenuItem | null)[] {
  const { key } = session;
  return [
    { label: t('session.open'), run: () => void openSession(key) },
    { label: t('session.openSide'), run: () => void openSession(key, true) },
    null,
    { label: t('session.rename'), run: () => void renameSession(key) },
    { label: t(session.pinned ? 'session.unpin' : 'session.pin'), run: () => void window.lora.setPinned(key, !session.pinned) },
    { label: t(session.archived ? 'session.unarchive' : 'session.archive'), run: () => void window.lora.setArchived(key, !session.archived) },
    { label: t('session.openFolder'), run: () => void window.lora.openFolder(key) },
    null,
    { label: t('session.delete'), danger: true, disabled: session.live, run: () => void deleteSession(key) },
  ];
}

function accountMenu(account: AccountView): (MenuItem | null)[] {
  return [
    { label: t('account.newSession'), disabled: !account.signedIn, run: () => void newSession(account.id) },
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

function folderGroup(accountId: string, cwd: string, sessions: SessionView[], now: number): HTMLElement {
  const id = `${accountId}|${cwd}`;
  const open = Boolean(query) || !collapsed.has(id);
  const all = Boolean(query) || expanded.has(id);
  const shown = all ? sessions : sessions.slice(0, FOLDER_PREVIEW);
  const hidden = sessions.length - shown.length;
  return h(
    'section',
    { className: 'folder' },
    h(
      'button',
      { className: 'folder-head', data: { action: 'toggle', id, focus: id }, 'aria-expanded': String(open), title: cwd },
      h('span', { className: 'chevron' }, open ? '▾' : '▸'),
      h('span', { className: 'folder-name' }, folderName(cwd)),
      h('span', { className: 'count' }, String(sessions.length)),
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

function accountGroup(account: AccountView, sessions: SessionView[], now: number): HTMLElement {
  const open = Boolean(query) || !collapsed.has(account.id);
  const newestFirst = [...sessions].sort((a, b) => b.lastActivity - a.lastActivity);
  const pinned = query ? [] : newestFirst.filter((session) => session.pinned);
  const folders = new Map<string, { cwd: string; sessions: SessionView[] }>();
  for (const session of newestFirst) {
    if (pinned.includes(session)) continue;
    const id = session.cwd.toLowerCase();
    const folder = folders.get(id) ?? { cwd: session.cwd, sessions: [] };
    folder.sessions.push(session);
    folders.set(id, folder);
  }
  const empty = !sessions.length && !query && account.signedIn;
  return h(
    'section',
    { className: 'account', data: { account: account.id } },
    h(
      'div',
      { className: 'account-head' },
      h(
        'button',
        { className: 'account-name', data: { action: 'toggle', id: account.id, focus: account.id }, 'aria-expanded': String(open), title: account.configDir },
        h('span', { className: 'chevron' }, open ? '▾' : '▸'),
        h('span', {}, account.name),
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
    ...(open
      ? [
          pinned.length > 0 &&
            h(
              'section',
              { className: 'folder' },
              h('div', { className: 'folder-head' }, h('span', { className: 'chevron' }, '★'), h('span', { className: 'folder-name' }, t('sidebar.pinned'))),
              ...pinned.map((session) => sessionRow(session, now, true)),
            ),
          ...[...folders.values()].map((folder) => folderGroup(account.id, folder.cwd, folder.sessions, now)),
          empty && h('p', { className: 'empty' }, t(store.app.indexing ? 'sidebar.indexing' : 'sidebar.noSessions')),
        ]
      : []),
  );
}

function draw(): void {
  // Replacing the rows under a pressed pointer would swallow the click.
  if (pointerDown) return;
  const { accounts } = store.app;
  const now = Date.now();
  const sessions = visibleSessions();
  const groups = accounts
    .map((account) => ({ account, sessions: sessions.filter((session) => session.accountId === account.id) }))
    .filter(({ sessions: own }) => !query || own.length > 0);

  const content = h('div');
  if (!accounts.length) content.append(h('p', { className: 'empty' }, t('sidebar.noAccounts')));
  if (query && searching) content.append(h('p', { className: 'empty' }, t('sidebar.searching')));
  else if (query && !groups.length) content.append(h('p', { className: 'empty' }, t('sidebar.noMatches', { query })));
  content.append(...groups.map(({ account, sessions: own }) => accountGroup(account, own, now)));

  if (content.innerHTML !== drawn) {
    drawn = content.innerHTML;
    const focused = (document.activeElement as HTMLElement | null)?.dataset.focus;
    list.replaceChildren(...content.childNodes);
    if (focused) list.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }

  newButton.replaceChildren(h('span', { className: 'plus' }, '+'), h('span', {}, t('sidebar.newSession')), h('kbd', {}, 'Ctrl T'));
  search.placeholder = t('sidebar.search');
  search.setAttribute('aria-label', t('sidebar.search'));
  const archived = store.app.sessions.filter((session) => session.archived).length;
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
      if (session) void openSession(session.key, event.ctrlKey);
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
  root.append(h('div', { className: 'brand' }, h('span', { className: 'prompt' }, '›_'), 'lora harness'), newButton, search, list, footer);
  list.addEventListener('click', onClick);
  list.addEventListener('contextmenu', onContextMenu);
  list.addEventListener('keydown', moveFocus);
  list.addEventListener('pointerdown', () => (pointerDown = true));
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
