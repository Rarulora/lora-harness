import type { SessionView } from '../shared/types';
import { accountTag } from './account-label';
import { focusTerminal, showTab } from './actions';
import { drawParts, h } from './dom';
import { statusMark } from './status';
import { onRender, sessionTitle, store, t } from './store';

/** These ask a question rather than for permission, so only the terminal can answer them. */
const TERMINAL_ONLY = new Set(['AskUserQuestion', 'ExitPlanMode']);

/** Sessions in this window that wait for an approval, the one that has waited longest first. */
export const waitingApprovals = (): SessionView[] =>
  store.app.sessions
    .filter((session) => session.approval && session.tabId && store.tabs.has(session.tabId))
    .sort((a, b) => a.approval!.at - b.approval!.at);

export function approvalDetail(session: SessionView): HTMLElement {
  const { tool, detail } = session.approval!;
  return h('div', { className: 'approval-detail', title: detail }, h('span', { className: 'approval-tool' }, tool || '?'), detail && h('code', {}, detail));
}

/** Allow, deny and go to the terminal. `before` runs ahead of going there, for views that should close first. */
export function approvalActions(session: SessionView, before?: () => void): HTMLElement {
  const tabId = session.tabId!;
  const go = h(
    'button',
    {
      className: 'approval-show',
      onClick: (event: Event) => {
        event.stopPropagation();
        before?.();
        showTab(tabId);
      },
    },
    t('inbox.show'),
  );
  if (TERMINAL_ONLY.has(session.approval?.tool ?? '')) {
    return h('div', { className: 'approval-actions' }, h('span', { className: 'dim' }, t('inbox.answerInTerminal')), go);
  }
  const answer = (allow: boolean) => (event: Event) => {
    event.stopPropagation();
    window.lora.answerApproval(tabId, allow);
  };
  return h(
    'div',
    { className: 'approval-actions' },
    h('button', { className: 'approval-allow', onClick: answer(true) }, t('inbox.allow')),
    h('button', { className: 'approval-deny', onClick: answer(false) }, t('inbox.deny')),
    go,
  );
}

const sign = (session: SessionView) => JSON.stringify([session.key, session.title, session.approval, store.app.settings.language]);

let panel: HTMLElement | null = null;
const list = h('div', { className: 'inbox-list' });

const onOutside = (event: Event) => {
  const target = event.target as HTMLElement;
  if (panel && !panel.contains(target) && !target.closest('.inbox-button')) closeInbox();
};
const onKey = (event: KeyboardEvent) => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  closeInbox();
  focusTerminal();
};

function closeInbox(): void {
  panel?.remove();
  panel = null;
  document.removeEventListener('pointerdown', onOutside, true);
  document.removeEventListener('keydown', onKey, true);
}

/** Every approval this window waits for, in one list. */
export function toggleInbox(): void {
  if (panel) return closeInbox();
  panel = h(
    'div',
    { className: 'inbox', role: 'dialog', 'aria-label': t('inbox.title') },
    h('header', {}, h('h2', {}, t('inbox.title')), h('button', { className: 'inbox-close', 'aria-label': t('common.close'), onClick: closeInbox }, '×')),
    list,
    h('p', { className: 'dim inbox-hint' }, t('inbox.hint')),
  );
  document.body.append(panel);
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  draw();
  panel.querySelector<HTMLElement>('.approval-allow, .approval-show, .inbox-close')?.focus();
}

function draw(): void {
  if (!panel) return;
  const sessions = waitingApprovals();
  drawParts(
    list,
    sessions.length
      ? sessions.map((session) => ({
          key: session.key,
          sign: sign(session),
          build: () =>
            h(
              'div',
              { className: 'approval-card' },
              h('div', { className: 'approval-head' }, statusMark(session), h('span', { className: 'title' }, sessionTitle(session)), accountTag(session.accountId)),
              approvalDetail(session),
              approvalActions(session, closeInbox),
            ),
        }))
      : [{ key: 'empty', sign: store.app.settings.language, build: () => h('p', { className: 'empty' }, t('inbox.empty')) }],
  );
}

export const mountInbox = (): void => void onRender(draw);
