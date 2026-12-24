import { accountTag } from './account-label';
import { focusTerminal, showTab, views, watches } from './actions';
import { approvalActions, approvalDetail } from './approvals';
import { contextMeter } from './context-meter';
import { type Part, drawParts, h } from './dom';
import { enterCards } from './motion';
import { pulseLine } from './pulse';
import { statusMark } from './status';
import { type UiTab, findSession, hasEnded, onRender, render, store, t, tabTitle } from './store';

const LINES = 9;
const REFRESH_MS = 1_000;
const ORDER = { waiting: 0, running: 1, done: 2 };

let open = false;
let timer = 0;
let pressed = false;
const heading = h('h2');
const summary = h('span', { className: 'dim' });
const closeButton = h('button', { className: 'tower-close', onClick: () => closeTower() }, '×');
const grid = h('div', { className: 'tower-grid' });
const overlay = h('div', { className: 'tower', hidden: true }, h('header', { className: 'tower-head' }, heading, summary, closeButton), grid);

export const isTowerOpen = (): boolean => open;

/** Escape closes the tower wherever the focus is, also after a click that rebuilt the card under it. */
function onEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || document.querySelector('dialog[open], .inbox')) return;
  event.preventDefault();
  event.stopPropagation();
  closeTower();
}

export function toggleTower(): void {
  if (open) return closeTower();
  open = true;
  document.addEventListener('keydown', onEscape, true);
  overlay.hidden = false;
  draw();
  enterCards(grid.children);
  timer = window.setInterval(draw, REFRESH_MS);
  render();
  grid.querySelector<HTMLElement>('.tower-card')?.focus();
}

export function closeTower(): void {
  if (!open) return;
  open = false;
  document.removeEventListener('keydown', onEscape, true);
  overlay.hidden = true;
  clearInterval(timer);
  focusTerminal();
}

function go(tabId: string): void {
  closeTower();
  showTab(tabId);
}

function card(tab: UiTab): Part {
  const session = findSession(tab.sessionKey);
  const lines = views.get(tab.id)?.lastLines(LINES) ?? watches.get(tab.id)?.lastWords?.text.split('\n').slice(-LINES) ?? [];
  const state = hasEnded(tab) ? 'ended' : (session?.status ?? 'done');
  const title = tabTitle(tab);
  return {
    key: tab.id,
    sign: JSON.stringify([title, state, session?.unread, session?.context, session?.approval, lines, store.app.settings.language, store.app.accounts.length, store.app.settings.motion, store.app.settings.workLight]),
    build: () =>
      h(
        'div',
        {
          className: `tower-card ${state}${state === 'running' ? ' glow' : ''}`,
          tabIndex: 0,
          role: 'button',
          data: { tab: tab.id, focus: tab.id },
          onClick: () => go(tab.id),
          onKeydown: (event: KeyboardEvent) => {
            if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
            event.preventDefault();
            go(tab.id);
          },
        },
        h('div', { className: 'tower-card-head' }, statusMark(session), h('span', { className: 'title' }, title), accountTag(tab.accountId), contextMeter(session)),
        h('pre', { className: 'tower-lines' }, lines.length ? lines.join('\n') : t('tower.noOutput')),
        session?.approval && !hasEnded(tab)
          ? h('div', { className: 'tower-approval' }, approvalDetail(session), approvalActions(session, closeTower))
          : h('div', { className: 'tower-state' }, h('span', {}, hasEnded(tab) ? t('tab.ended') : t(`session.${session?.status ?? 'done'}`)), state === 'running' && pulseLine(tab.id)),
      ),
  };
}

function draw(): void {
  if (!open || pressed) return;
  const tabs = store.layout.tabs.map((id) => store.tabs.get(id)).filter((tab) => tab !== undefined);
  const rank = (tab: UiTab) => (hasEnded(tab) ? 3 : ORDER[findSession(tab.sessionKey)?.status ?? 'done']);
  const sorted = tabs.map((tab, index) => ({ tab, index })).sort((a, b) => rank(a.tab) - rank(b.tab) || a.index - b.index);
  const count = (status: 'waiting' | 'running') => tabs.filter((tab) => !hasEnded(tab) && findSession(tab.sessionKey)?.status === status).length;
  heading.textContent = t('tower.title');
  summary.textContent = t('tower.summary', { count: tabs.length, waiting: count('waiting'), running: count('running') });
  closeButton.title = t('tower.close');
  closeButton.setAttribute('aria-label', t('tower.close'));
  drawParts(
    grid,
    sorted.length
      ? sorted.map(({ tab }) => card(tab))
      : [{ key: 'empty', sign: store.app.settings.language, build: () => h('p', { className: 'empty' }, t('tower.empty')) }],
    true,
  );
}

/** Arrow keys move between the cards. */
function moveFocus(event: KeyboardEvent): void {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (!step) return;
  const cards = [...grid.querySelectorAll<HTMLElement>('.tower-card')];
  const index = cards.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  event.preventDefault();
  cards[(index + step + cards.length) % cards.length]?.focus();
}

export function mountTower(): void {
  document.getElementById('panes')!.append(overlay);
  overlay.addEventListener('keydown', moveFocus);
  overlay.addEventListener('pointerdown', () => (pressed = true));
  addEventListener('pointerup', () => {
    if (!pressed) return;
    // The click event comes right after this one.
    setTimeout(() => {
      pressed = false;
      draw();
    });
  });
  onRender(draw);
}
