import { folderName, matchesWords } from '../shared/text';
import type { SearchHit, SessionView } from '../shared/types';
import { newSession, openSession } from './actions';
import { commands } from './commands';
import { h } from './dom';
import { ago } from './format';
import { statusMark } from './status';
import { findAccount, findSession, inMode, sessionTitle, store, t } from './store';

const MAX_RESULTS = 60;
const MAX_FOLDERS = 5;
const MAX_FOUND = 8;
const SEARCH_DELAY_MS = 250;

function sessionsFor(query: string): SessionView[] {
  return store.app.sessions
    .filter(inMode)
    .filter((session) =>
      query
        ? matchesWords(query, [session.title, session.cwd, session.branch, findAccount(session.accountId)?.name ?? ''])
        : !session.archived,
    )
    .sort((a, b) => Number(b.tabId !== null) - Number(a.tabId !== null) || b.lastActivity - a.lastActivity)
    .slice(0, MAX_RESULTS);
}

function foldersFor(query: string): string[] {
  const folders = new Map<string, string>();
  for (const session of [...store.app.sessions].filter(inMode).sort((a, b) => b.lastActivity - a.lastActivity)) {
    const id = session.cwd.toLowerCase();
    if (session.cwd && !folders.has(id) && matchesWords(query, [folderName(session.cwd), session.cwd])) folders.set(id, session.cwd);
  }
  return [...folders.values()].slice(0, MAX_FOLDERS);
}

const describe = (session: SessionView) =>
  [findAccount(session.accountId)?.name, folderName(session.cwd), session.branch].filter(Boolean).join(' · ');

/**
 * Ctrl+K: sessions first, then commands, folders to start in and matches inside conversations.
 * A leading ">" lists commands only.
 */
export function togglePalette(): void {
  const open = document.querySelector<HTMLDialogElement>('dialog.palette');
  if (open) return open.close();

  const before = document.activeElement as HTMLElement | null;
  let rows: { element: HTMLElement; run: () => void }[] = [];
  let selected = 0;
  let chosen: (() => void) | null = null;
  let found: SearchHit[] = [];
  let foundFor = '';
  let searching = false;
  let searchTimer = 0;
  const options = h('div', { className: 'palette-results', role: 'listbox', id: 'palette-results' });

  const choose = (index: number) => {
    const row = rows[index];
    if (!row) return;
    chosen = row.run;
    dialog.close();
  };
  const select = (index: number) => {
    selected = Math.max(0, Math.min(index, rows.length - 1));
    for (const [position, { element }] of rows.entries()) element.setAttribute('aria-selected', String(position === selected));
    rows[selected]?.element.scrollIntoView({ block: 'nearest' });
  };
  const row = (run: () => void, className: string, ...children: (Node | string | false | null | undefined)[]) => {
    const index = rows.length;
    const element = h(
      'div',
      { className: `palette-item${className}`, role: 'option', onClick: () => choose(index), onPointermove: () => index !== selected && select(index) },
      ...children,
    );
    rows.push({ element, run });
    return element;
  };
  const group = (label: string) => h('div', { className: 'palette-group', role: 'presentation' }, label);
  const parse = () => {
    const raw = input.value.trim();
    const onlyCommands = raw.startsWith('>');
    return { onlyCommands, query: onlyCommands ? raw.slice(1).trim() : raw };
  };

  const draw = (keepSelection = false) => {
    const now = Date.now();
    const { language } = store.app.settings;
    const { onlyCommands, query } = parse();
    rows = [];
    const nodes: HTMLElement[] = [];
    const sessions = onlyCommands ? [] : sessionsFor(query);
    if (query && sessions.length) nodes.push(group(t('palette.sessions')));
    for (const session of sessions) {
      nodes.push(
        row(
          () => void openSession(session.key),
          '',
          statusMark(session),
          h('span', { className: 'title' }, sessionTitle(session)),
          h('span', { className: 'dim' }, describe(session)),
          h('time', {}, session.tabId ? t('palette.openTab') : ago(session.lastActivity, now, language)),
        ),
      );
    }
    if (query || onlyCommands) {
      const matching = commands().filter((command) => !query || matchesWords(query, [command.label, command.keys]));
      if (matching.length) nodes.push(group(t('palette.commands')));
      for (const command of matching) {
        nodes.push(
          row(command.run, ' command', h('span', { className: 'palette-sign' }, '›'), h('span', { className: 'title' }, command.label), h('span'), command.keys ? h('kbd', {}, command.keys) : h('span')),
        );
      }
    }
    if (query && !onlyCommands) {
      const folders = foldersFor(query);
      if (folders.length) nodes.push(group(t('palette.folders')));
      for (const cwd of folders) {
        nodes.push(
          row(() => void newSession({ cwd }), ' folder', h('span', { className: 'palette-sign' }, '+'), h('span', { className: 'title' }, folderName(cwd)), h('span', { className: 'dim' }, cwd), h('span')),
        );
      }
      const listed = new Set(sessions.map(({ key }) => key));
      const inside = foundFor === query ? found.filter((hit) => !listed.has(hit.key)).map((hit) => ({ hit, session: findSession(hit.key) })) : [];
      const shown = inside.filter((item): item is { hit: SearchHit; session: SessionView } => item.session !== undefined && inMode(item.session)).slice(0, MAX_FOUND);
      if (shown.length || searching) nodes.push(group(searching ? t('sidebar.searching') : t('palette.found')));
      for (const { hit, session } of shown) {
        nodes.push(
          row(
            () => void openSession(session.key),
            ' found',
            statusMark(session),
            h('span', { className: 'title' }, sessionTitle(session)),
            h('span', { className: 'dim snippet-line' }, hit.snippet),
            h('time', {}, ago(session.lastActivity, now, language)),
          ),
        );
      }
    }
    if (!rows.length && !searching) nodes.push(h('p', { className: 'empty' }, t('palette.empty')));
    options.replaceChildren(...nodes);
    select(keepSelection ? selected : 0);
  };

  const lookInside = () => {
    clearTimeout(searchTimer);
    const { onlyCommands, query } = parse();
    searching = !onlyCommands && query.length > 1 && foundFor !== query;
    if (!searching) return;
    searchTimer = window.setTimeout(async () => {
      const hits = await window.lora.searchSessions(query);
      if (parse().query !== query) return;
      found = hits;
      foundFor = query;
      searching = false;
      if (dialog.open) draw(true);
    }, SEARCH_DELAY_MS);
  };

  const input = h('input', {
    type: 'text',
    placeholder: t('palette.placeholder'),
    'aria-label': t('palette.placeholder'),
    'aria-controls': 'palette-results',
    spellcheck: false,
    onInput: () => {
      lookInside();
      draw();
    },
    onKeydown: (event: KeyboardEvent) => {
      if (event.key === 'ArrowDown') select(selected + 1);
      else if (event.key === 'ArrowUp') select(selected - 1);
      else if (event.key === 'Enter') choose(selected);
      else return;
      event.preventDefault();
    },
  });
  const dialog = h('dialog', { className: 'palette' }, input, options);
  dialog.addEventListener('pointerdown', (event) => event.target === dialog && dialog.close());
  dialog.addEventListener('close', () => {
    clearTimeout(searchTimer);
    dialog.remove();
    if (chosen) chosen();
    else if (before?.isConnected) before.focus();
  });
  document.body.append(dialog);
  dialog.showModal();
  draw();
  input.focus();
}
