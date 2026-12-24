import { accountTag } from './account-label';
import { focusTerminal, showTab } from './actions';
import { approvalActions, approvalDetail } from './approvals';
import { contextMeter } from './context-meter';
import { type Part, drawParts, h } from './dom';
import { withKeys } from './keys';
import { limitBars } from './limit-bars';
import { statusMark } from './status';
import { type UiTab, accountColor, findSession, hasEnded, onRender, render, store, t, tabTitle } from './store';

let mini = false;
const counts = h('span', { className: 'mini-counts' });
const back = h('button', { className: 'mini-back', onClick: () => void toggleMini() }, '⤢');
const list = h('div', { className: 'mini-list' });
const limits = h('div', { className: 'mini-limits' });
const root = h('div', { id: 'mini', hidden: true }, h('header', { className: 'mini-head' }, h('span', { className: 'prompt' }, '›_'), counts, back), list, limits);

/** The app as a small strip that stays on top: what every session does, the limits, and approvals to answer. */
export async function toggleMini(): Promise<void> {
  mini = !mini;
  document.body.classList.toggle('mini', mini);
  root.hidden = !mini;
  await window.lora.setMini(mini);
  if (mini) render();
  else focusTerminal();
}

const leave = (tabId: string) => () => void toggleMini().then(() => showTab(tabId));

function row(tab: UiTab): Part {
  const session = findSession(tab.sessionKey);
  const title = tabTitle(tab);
  return {
    key: tab.id,
    sign: JSON.stringify([title, hasEnded(tab), session?.status, session?.unread, session?.context, session?.approval, store.app.settings.language]),
    build: () =>
      h(
        'div',
        { className: `mini-row${hasEnded(tab) ? ' ended' : session?.status === 'running' ? ' flow' : ''}`, onClick: leave(tab.id) },
        h('div', { className: 'mini-row-head' }, statusMark(session), h('span', { className: 'title' }, title), accountTag(tab.accountId), contextMeter(session)),
        session?.approval && !hasEnded(tab) && h('div', { className: 'mini-approval' }, approvalDetail(session), approvalActions(session, () => void toggleMini())),
      ),
  };
}

function draw(): void {
  if (!mini) return;
  const now = Date.now();
  const tabs = store.layout.tabs.map((id) => store.tabs.get(id)).filter((tab) => tab !== undefined);
  const count = (status: 'waiting' | 'running') => tabs.filter((tab) => !hasEnded(tab) && findSession(tab.sessionKey)?.status === status).length;
  counts.textContent = t('tower.summary', { count: tabs.length, waiting: count('waiting'), running: count('running') });
  back.title = withKeys(t('mini.back'), 'mini');
  back.setAttribute('aria-label', t('mini.back'));
  drawParts(list, tabs.length ? tabs.map(row) : [{ key: 'empty', sign: store.app.settings.language, build: () => h('p', { className: 'empty' }, t('tower.empty')) }], true);
  const minute = Math.floor(now / 60_000);
  drawParts(
    limits,
    store.app.accounts
      .filter((account) => account.signedIn)
      .map((account) => ({
        key: account.id,
        sign: JSON.stringify([account.name, account.limits, minute, store.app.settings.language]),
        build: () =>
          h('div', { className: 'mini-account', style: `--tag:${accountColor(account.id)}` }, h('span', { className: 'mini-account-name' }, account.name), limitBars(account, now, true)),
      })),
  );
}

export function mountMini(): void {
  document.body.append(root);
  onRender(draw);
}
