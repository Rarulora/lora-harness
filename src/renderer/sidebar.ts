import { folderName, matchesWords } from '../shared/text';
import type { AccountView, SearchHit, SessionView } from '../shared/types';
import { accountLabel, accountTag } from './account-label';
import { accountMenu, filterAccount } from './account-menu';
import { addAccount, focusedTab, newSession, openSession, setCodeMode, signIn } from './actions';
import { type Part, drawParts, h, part } from './dom';
import { beginDrag } from './drag';
import { ago } from './format';
import { keysFor, spaced, withKeys } from './keys';
import { limitBars } from './limit-bars';
import { openMenu } from './menu';
import { isPanelShown, showPanel } from './panels';
import { sessionMenu } from './session-menu';
import { statusMark } from './status';
import { accountColor, findAccount, findSession, inMode, onRender, preferences, render, sessionTitle, store, t } from './store';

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

const root = document.getElementById('sidebar')!;
const heading = h('h2');
/** Says that the list is narrowed to one account, and ends that. */
const filter = h('button', { className: 'filter', onClick: () => store.onlyAccount && filterAccount(store.onlyAccount) });
/** The accounts stay in view while the folders scroll. */
const accountList = h('div', { className: 'accounts' });
const folderList = h('div', { className: 'folders' });
const modeSwitch = h('button', { id: 'code-mode', role: 'switch', onClick: () => setCodeMode(!store.app.settings.codeMode) });
const list = h('nav', { id: 'sessions' }, accountList, modeSwitch, folderList);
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

const listed = (session: SessionView): boolean => inMode(session) && (store.onlyAccount === null || session.accountId === store.onlyAccount);

function visibleSessions(): SessionView[] {
  const sessions = store.app.sessions.filter(listed).sort((a, b) => b.lastActivity - a.lastActivity);
  if (!query) return sessions.filter((session) => showArchived || !session.archived);
  return sessions.filter(
    (session) => hits.has(session.key) || matchesWords(query, [session.title, session.cwd, session.branch, findAccount(session.accountId)?.name ?? '']),
  );
}

function sessionRow(session: SessionView, now: number, withFolder = false): Part {
  const { key, accountId, cwd, branch, status, live, unread, archived } = session;
  const { language } = store.app.settings;
  const title = sessionTitle(session);
  const snippet = hits.get(key);
  const time = ago(session.lastActivity, now, language);
  const active = key === focusedTab()?.sessionKey;
  return {
    key,
    sign: JSON.stringify([language, title, cwd, branch, status, live, unread, archived, findAccount(accountId)?.name, time, active, snippet, withFolder]),
    build: () =>
      h(
        'div',
        { className: `session${active ? ' active' : ''}${unread ? ' unread' : ''}${status === 'running' ? ' flow' : ''}`, data: { key } },
        h(
          'button',
          { className: 'session-open', data: { action: 'open', focus: key }, title: `${title}\n${cwd}` },
          statusMark(session),
          h('span', { className: 'title' }, title),
          h('time', {}, time),
          h(
            'span',
            { className: 'details' },
            accountTag(accountId),
            h('span', { className: `state ${status}` }, t(`session.${status}`)),
            h('span', { className: 'branch' }, branch ?? t('session.noBranch')),
            withFolder && h('span', { className: 'in-folder' }, folderName(cwd)),
            archived && h('span', {}, t('session.archived')),
          ),
          snippet && h('span', { className: 'snippet' }, snippet),
        ),
        h('button', { className: 'more', data: { action: 'session-menu' }, 'aria-label': t('session.menu'), title: t('session.menu') }, '⋯'),
      ),
  };
}

/** The same folder can be written with other slashes or letter case in another account. */
const folderId = (cwd: string) => cwd.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();

const sections = new Map<string, HTMLElement>();

/** A folder keeps its element for as long as it is listed. Only the rows in it change. */
function section(key: string, rows: Part[]): Part {
  let element = sections.get(key);
  if (!element) sections.set(key, (element = h('section', { className: 'folder' })));
  drawParts(element, rows, true);
  return { key, sign: '', build: () => element };
}

function folderGroup(id: string, cwd: string, sessions: SessionView[], now: number): Part {
  const open = Boolean(query) || !collapsed.has(id);
  const all = Boolean(query) || expanded.has(id);
  const shown = all ? sessions : sessions.slice(0, FOLDER_PREVIEW);
  const hidden = sessions.length - shown.length;
  const name = folderName(cwd);
  const newLabel = t('sidebar.newInFolder', { folder: name });
  const head = () =>
    h(
      'div',
      { className: 'folder-row' },
      h(
        'button',
        { className: 'folder-head', data: { action: 'toggle', id, focus: id }, 'aria-expanded': String(open), title: cwd },
        h('span', { className: 'chevron' }, open ? '▾' : '▸'),
        h('span', { className: 'folder-name' }, name),
        h('span', { className: 'count' }, String(sessions.length)),
      ),
      h('button', { className: 'more', data: { action: 'new-here', cwd }, 'aria-label': newLabel, title: newLabel }, '+'),
    );
  const rows: Part[] = [{ key: 'head', sign: JSON.stringify([cwd, open, sessions.length, newLabel]), build: head }];
  if (open) rows.push(...shown.map((session) => sessionRow(session, now)));
  if (open && !query && sessions.length > FOLDER_PREVIEW) {
    const label = hidden ? t('sidebar.showMore', { count: hidden }) : t('sidebar.showLess');
    rows.push({ key: 'more', sign: label, build: () => h('button', { className: 'show-more', data: { action: 'expand', id, focus: `more:${id}` } }, label) });
  }
  return section(`folder:${id}`, rows);
}

function accountRow(account: AccountView, now: number): HTMLElement {
  const only = store.onlyAccount === account.id;
  return h(
    'section',
    { className: `account${store.onlyAccount !== null && !only ? ' aside' : ''}`, data: { account: account.id }, style: `--tag:${accountColor(account.id)}` },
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
function folderGroups(sessions: SessionView[], now: number): Part[] {
  const parts = store.app.settings.sidebarParts.map(({ id, visible }) => (visible ? id : ''));
  const pinned: SessionView[] = [];
  const folders = new Map<string, { cwd: string; sessions: SessionView[] }>();
  for (const session of sessions) {
    if (session.pinned && !query && parts.includes('pinned')) {
      pinned.push(session);
      continue;
    }
    const id = folderId(session.project);
    const folder = folders.get(id) ?? { cwd: session.project, sessions: [] };
    folder.sessions.push(session);
    folders.set(id, folder);
  }
  const groups = [...folders].map(([id, folder]) => folderGroup(id, folder.cwd, folder.sessions, now));
  if (pinned.length) {
    const head = h('div', { className: 'folder-head' }, h('span', { className: 'chevron' }, '★'), h('span', { className: 'folder-name' }, t('sidebar.pinned')));
    const own = section('pinned', [part('head', head), ...pinned.map((session) => sessionRow(session, now, true))]);
    if (parts.indexOf('pinned') < parts.indexOf('folders')) groups.unshift(own);
    else groups.push(own);
  }
  const listed = new Set(groups.map(({ key }) => key));
  for (const key of sections.keys()) if (!listed.has(key)) sections.delete(key);
  return groups;
}

function draw(): void {
  // Replacing the rows under a pressed pointer would swallow the click.
  if (pointerDown) return;
  const { accounts } = store.app;
  const now = Date.now();
  const { codeMode, sidebarParts } = store.app.settings;
  if (!findAccount(store.onlyAccount ?? '')) store.onlyAccount = null;
  for (const element of [newButton, searchRow, list, footer, head]) element.hidden = !isPanelShown('sessions');
  const place = (id: string) => sidebarParts.findIndex((candidate) => candidate.id === id);
  const isOn = (id: string) => sidebarParts[place(id)]?.visible ?? true;
  for (const [id, element] of [['accounts', accountList], ['codeMode', modeSwitch], ['folders', folderList]] as const) element.style.order = String(place(id));
  const sessions = visibleSessions();

  const messages: string[] = [];
  if (!accounts.length) messages.push(t('sidebar.noAccounts'));
  if (query && searching) messages.push(t('sidebar.searching'));
  else if (query && !sessions.length) messages.push(t('sidebar.noMatches', { query }));
  else if (!sessions.length && accounts.length) {
    messages.push(t(store.app.indexing ? 'sidebar.indexing' : codeMode ? 'sidebar.noCodeSessions' : 'sidebar.noSessions'));
  }

  accountList.classList.toggle('below', place('accounts') > place('folders'));
  accountList.hidden = Boolean(query) || !accounts.length || !isOn('accounts');
  // Without the switch nobody could tell why the other sessions are gone.
  modeSwitch.hidden = !isOn('codeMode') && !codeMode;
  heading.textContent = t('sidebar.sessions');
  const only = findAccount(store.onlyAccount ?? '');
  filter.hidden = !only || !accountList.hidden;
  if (only) filter.replaceChildren(t('sidebar.only', { account: only.name }), h('span', {}, ' ×'));
  drawParts(accountList, accounts.map((account) => part(account.id, accountRow(account, now))));
  drawParts(folderList, [...messages.map((message, index) => part(`message:${index}`, h('p', { className: 'empty' }, message))), ...folderGroups(sessions, now)], true);

  drawParts(newButton, [
    part('plus', h('span', { className: 'plus' }, '+')),
    part('label', h('span', {}, t('sidebar.newSession'))),
    part('keys', h('kbd', {}, spaced(keysFor('newSession')))),
  ]);
  drawParts(modeSwitch, [part('switch', h('span', { className: 'switch' })), part('label', h('span', {}, t('sidebar.codeMode')))]);
  modeSwitch.setAttribute('aria-checked', String(codeMode));
  modeSwitch.title = withKeys(t('settings.codeModeHint'), 'codeMode');
  search.placeholder = t('sidebar.search');
  search.setAttribute('aria-label', t('sidebar.search'));
  drawFooter(store.app.sessions.filter((session) => session.archived && listed(session)).length);
}

function toggleArchived(): void {
  showArchived = !showArchived;
  render();
}

function drawFooter(archived: number): void {
  const buttons = [
    part('add', h('button', { onClick: () => void addAccount() }, `+ ${t('sidebar.addAccount')}`)),
  ];
  if (archived || showArchived) {
    const label = t(showArchived ? 'sidebar.hideArchived' : 'sidebar.showArchived', { count: archived });
    buttons.unshift(part('archived', h('button', { onClick: toggleArchived }, label)));
  }
  drawParts(footer, buttons);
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
      if (account) filterAccount(account.id);
      break;
    case 'new-here':
      void newSession({ accountId: store.onlyAccount ?? undefined, cwd: target.dataset.cwd });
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

const head = h('div', { className: 'panel-head' }, heading);
const searchRow = h('div', { className: 'search-row' }, search, filter);

export const focusSearch = (): void => {
  showPanel('sessions');
  // It can only take the focus once the sidebar is there again.
  setTimeout(() => {
    search.focus();
    search.select();
  });
};

export function mountSidebar(): void {
  root.append(head, newButton, searchRow, list, footer);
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
  setWidth(preferences.get('sidebarWidth', 290));
  resizer.addEventListener('pointerdown', (event) => {
    resizer.setPointerCapture(event.pointerId);
    const widthAt = ({ clientX }: PointerEvent) =>
      store.app.settings.sidebar === 'right' ? innerWidth - clientX : clientX - document.getElementById('rail')!.offsetWidth;
    const move = (moved: PointerEvent) => setWidth(widthAt(moved));
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener(
      'pointerup',
      (up) => {
        resizer.removeEventListener('pointermove', move);
        preferences.set('sidebarWidth', widthAt(up));
      },
      { once: true },
    );
  });
}