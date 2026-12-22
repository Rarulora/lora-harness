import type { MessageKey } from '../i18n';
import type { ChangedFile, ChangesResult, DiffResult } from '../shared/types';
import { focusTerminal, focusedTab } from './actions';
import { type Part, drawParts, h, part } from './dom';
import { isPanelShown } from './panels';
import { findSession, onRender, sessionTitle, store, t } from './store';

const REFRESH_MS = 5_000;
const MAX_LINES = 6_000;
const MARKS: Record<ChangedFile['kind'], { sign: string; name: MessageKey }> = {
  added: { sign: 'A', name: 'changes.added' },
  changed: { sign: 'M', name: 'changes.changed' },
  deleted: { sign: 'D', name: 'changes.deleted' },
  renamed: { sign: 'R', name: 'changes.renamed' },
  untracked: { sign: '+', name: 'changes.untracked' },
  conflict: { sign: '!', name: 'changes.conflict' },
};

export const changesPanel = h('div', { id: 'changes', hidden: true });
const view = h('div', { className: 'diff', hidden: true });

/** The session the list belongs to, and what git said about its folder. */
let key: string | null = null;
let result: ChangesResult | null = null;
let watched = '';
let reading = false;
let again = false;
/** The file on the screen. */
let open: { key: string; path: string; diff: DiffResult | null } | null = null;

async function refresh(): Promise<void> {
  if (reading) return void (again = true);
  reading = true;
  do {
    again = false;
    const wanted = key;
    const next = wanted ? await window.lora.gitChanges(wanted) : null;
    if (wanted !== key) again = true;
    else result = next;
  } while (again);
  reading = false;
  draw();
  if (open) await readOpen();
}

async function readOpen(): Promise<void> {
  const wanted = open;
  if (!wanted) return;
  const diff = await window.lora.gitDiff(wanted.key, wanted.path);
  if (open !== wanted) return;
  const changed = JSON.stringify(diff) !== JSON.stringify(wanted.diff);
  wanted.diff = diff;
  if (changed) drawDiff();
}

function show(path: string): void {
  if (!key) return;
  if (!open) document.addEventListener('keydown', onKey, true);
  open = { key, path, diff: null };
  view.hidden = false;
  draw();
  void readOpen();
}

export function closeDiff(): void {
  if (!open) return;
  open = null;
  view.hidden = true;
  view.replaceChildren();
  document.removeEventListener('keydown', onKey, true);
  draw();
  focusTerminal();
}

function step(by: 1 | -1): void {
  if (!open || !result?.ok || !result.files.length) return;
  const { files } = result;
  const index = files.findIndex(({ path }) => path === open!.path);
  show(files[(index + by + files.length) % files.length]!.path);
}

function onKey(event: KeyboardEvent): void {
  if (event.ctrlKey || event.altKey || document.querySelector('dialog[open], .inbox, .menu, .tower:not([hidden])')) return;
  // Someone who types in the search box or next to the diff means that place.
  if (event.key !== 'Escape' && !view.contains(document.activeElement) && !changesPanel.contains(document.activeElement)) return;
  if (event.key === 'Escape') closeDiff();
  else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') step(event.key === 'ArrowRight' ? 1 : -1);
  else return;
  event.preventDefault();
  event.stopPropagation();
}

/** Puts "@path" into the prompt, the way Claude Code names files. */
function mention(path: string): void {
  const tab = [...store.tabs.values()].find((candidate) => candidate.sessionKey === open?.key && !candidate.exited);
  if (!tab) return;
  window.lora.write(tab.id, `@${path.includes(' ') ? `"${path}"` : path} `);
  closeDiff();
}

function lines(text: string): HTMLElement {
  const table = h('div', { className: 'diff-lines' });
  let before = 0;
  let after = 0;
  let inside = false;
  const all = text.split('\n');
  for (const line of all.slice(0, MAX_LINES)) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      inside = true;
      before = Number(hunk[1]);
      after = Number(hunk[2]);
      table.append(h('div', { className: 'diff-line hunk' }, h('span'), h('span'), h('code', {}, line)));
      continue;
    }
    // The lines above the first hunk only repeat the name of the file.
    if (!inside || line === '' || line.startsWith('\\')) continue;
    const kind = line.startsWith('+') ? 'plus' : line.startsWith('-') ? 'minus' : 'same';
    table.append(
      h(
        'div',
        { className: `diff-line ${kind}` },
        h('span', {}, kind === 'plus' ? '' : String(before++)),
        h('span', {}, kind === 'minus' ? '' : String(after++)),
        h('code', {}, line),
      ),
    );
  }
  return table;
}

function drawDiff(): void {
  if (!open) return;
  const { path, diff } = open;
  const button = (label: string, run: () => void, title = label) => h('button', { className: 'button', title, 'aria-label': title, onClick: run }, label);
  const content = !diff
    ? h('p', { className: 'empty' }, t('changes.reading'))
    : !diff.ok
      ? h('p', { className: 'empty' }, t(`error.${diff.error}`))
      : diff.binary
        ? h('p', { className: 'empty' }, t('changes.binary'))
        : diff.text
          ? lines(diff.text)
          : h('p', { className: 'empty' }, t('changes.same'));
  const cut = diff?.ok && (diff.cut || diff.text.split('\n').length > MAX_LINES);
  const { scrollTop } = view.querySelector('.diff-body') ?? { scrollTop: 0 };
  const samePath = view.dataset.path === path;
  const hadFocus = view.contains(document.activeElement);
  const isLive = [...store.tabs.values()].some((tab) => tab.sessionKey === open?.key && !tab.exited);
  view.dataset.path = path;
  view.replaceChildren(
    h(
      'header',
      { className: 'diff-head' },
      h('h2', { className: 'path', title: path }, path),
      button('↑', () => step(-1), t('changes.previous')),
      button('↓', () => step(1), t('changes.next')),
      isLive && button(t('changes.mention'), () => mention(path), t('changes.mentionHint')),
      button(t('media.showInFolder'), () => void window.lora.showChange(key ?? '', path)),
      h('button', { className: 'tower-close', 'aria-label': t('tower.close'), title: t('tower.close'), onClick: closeDiff }, '×'),
    ),
    h('div', { className: 'diff-body', tabIndex: 0 }, content, cut && h('p', { className: 'empty' }, t('changes.cut'))),
  );
  const body = view.querySelector<HTMLElement>('.diff-body')!;
  if (samePath) body.scrollTop = scrollTop;
  if (!samePath || hadFocus) body.focus({ preventScroll: true });
}

function fileRow(file: ChangedFile): Part {
  const slash = file.path.lastIndexOf('/');
  const { sign, name } = MARKS[file.kind];
  const on = open?.path === file.path;
  return part(
    file.path,
    h(
      'button',
      {
        className: `change ${file.kind}${on ? ' on' : ''}`,
        title: `${file.from ? `${file.from} → ` : ''}${file.path}\n${t(name)}`,
        data: { focus: file.path },
        onClick: () => (open?.path === file.path ? closeDiff() : show(file.path)),
      },
      h('span', { className: 'change-mark', 'aria-label': t(name) }, sign),
      h('span', { className: 'title' }, file.path.slice(slash + 1)),
      h('span', { className: 'change-count' }, file.added !== null && h('span', { className: 'plus' }, `+${file.added}`), ' ', file.removed !== null && h('span', { className: 'minus' }, `−${file.removed}`)),
      slash > 0 && h('span', { className: 'change-folder dim' }, file.path.slice(0, slash)),
    ),
  );
}

const files = h('div', { className: 'change-list' });

function draw(): void {
  const shown = isPanelShown('changes');
  changesPanel.hidden = !shown;
  if (open && (!shown || open.key !== key)) closeDiff();
  if (!shown) return;
  const session = findSession(key);
  const message = !session ? t('changes.noSession') : !result ? t('changes.reading') : !result.ok ? t(`error.${result.error}`) : result.files.length ? null : t('changes.none');
  const list = result?.ok && session ? result.files : [];
  const total = result?.ok ? result.total : 0;
  drawParts(changesPanel, [
    part('head', h('div', { className: 'panel-head' }, h('h2', {}, t('cmd.changes')))),
    ...(session ? [part('session', h('div', { className: 'change-session' }, h('span', { className: 'title' }, sessionTitle(session)), h('span', { className: 'dim branch' }, (result?.ok && result.branch) || t('session.noBranch'))))] : []),
    { key: 'files', sign: '', build: () => files },
  ]);
  drawParts(files, [
    ...(message ? [part('message', h('p', { className: 'empty' }, message))] : []),
    ...list.map(fileRow),
    ...(total > list.length ? [part('rest', h('p', { className: 'empty' }, t('changes.more', { count: total - list.length })))] : []),
  ]);
}

/** Follows the focused tab, and reads again when its session stops or starts working. */
function follow(): void {
  const session = findSession(focusedTab()?.sessionKey ?? null);
  const next = session?.key ?? null;
  const sign = isPanelShown('changes') ? JSON.stringify([next, session?.status]) : '';
  if (sign !== watched) {
    watched = sign;
    if (next !== key) {
      key = next;
      result = null;
    }
    if (sign) void refresh();
  }
  draw();
}

export function mountChanges(): void {
  document.getElementById('sidebar')!.append(changesPanel);
  document.getElementById('panes')!.append(view);
  onRender(follow);
  setInterval(() => {
    if (isPanelShown('changes') && key && document.hasFocus()) void refresh();
  }, REFRESH_MS);
}
