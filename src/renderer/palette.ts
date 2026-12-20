import { folderName, matchesWords } from '../shared/text';
import type { SessionView } from '../shared/types';
import { openSession } from './actions';
import { h } from './dom';
import { ago } from './format';
import { statusMark } from './status';
import { findAccount, inMode, sessionTitle, store, t } from './store';

const MAX_RESULTS = 60;

function results(query: string): SessionView[] {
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

/** Ctrl+K: type a few letters, press Enter, be in that session. */
export function togglePalette(): void {
  const open = document.querySelector<HTMLDialogElement>('dialog.palette');
  if (open) return open.close();

  const before = document.activeElement as HTMLElement | null;
  let found: SessionView[] = [];
  let selected = 0;
  let chosen: SessionView | undefined;
  const options = h('div', { className: 'palette-results', role: 'listbox', id: 'palette-results' });
  const choose = (index: number) => {
    chosen = found[index];
    dialog.close();
  };
  const select = (index: number) => {
    selected = Math.max(0, Math.min(index, found.length - 1));
    for (const [position, option] of [...options.children].entries()) option.setAttribute('aria-selected', String(position === selected));
    options.children[selected]?.scrollIntoView({ block: 'nearest' });
  };
  const draw = () => {
    const now = Date.now();
    found = results(input.value.trim());
    options.replaceChildren(
      ...(found.length
        ? found.map((session, index) =>
            h(
              'div',
              { className: 'palette-item', role: 'option', onClick: () => choose(index), onPointermove: () => index !== selected && select(index) },
              statusMark(session),
              h('span', { className: 'title' }, sessionTitle(session)),
              h('span', { className: 'dim' }, [findAccount(session.accountId)?.name, folderName(session.cwd), session.branch].filter(Boolean).join(' · ')),
              h('time', {}, session.tabId ? t('palette.openTab') : ago(session.lastActivity, now, store.app.settings.language)),
            ),
          )
        : [h('p', { className: 'empty' }, t('palette.empty'))]),
    );
    select(0);
  };
  const input = h('input', {
    type: 'text',
    placeholder: t('palette.placeholder'),
    'aria-label': t('palette.placeholder'),
    'aria-controls': 'palette-results',
    spellcheck: false,
    onInput: draw,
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
    dialog.remove();
    if (chosen) void openSession(chosen.key);
    else if (before?.isConnected) before.focus();
  });
  document.body.append(dialog);
  dialog.showModal();
  draw();
  input.focus();
}
