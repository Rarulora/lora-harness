import { limitsAt } from '../shared/limits';
import type { AccountView } from '../shared/types';
import { openAccountCard } from './account-menu';
import { focusedTab } from './actions';
import { toggleInbox, waitingApprovals } from './approvals';
import { type Part, drawParts, h, part } from './dom';
import { clock, percentText } from './format';
import { accountColor, findAccount, findSession, onRender, store, t } from './store';
import { pulseLine } from './pulse';
import { updateBar } from './update-bar';

const root = document.getElementById('statusbar')!;
const news = h('div', { id: 'update' });

/** The fuller one of the two limits, because that is the one that stops the work. */
function accountChip(account: AccountView, now: number): Part {
  const { language } = store.app.settings;
  const { fiveHour, weekly } = limitsAt(account.limits, now);
  const windows = [
    { name: t('limit.fiveHourLong'), ...fiveHour },
    { name: t('limit.weeklyLong'), ...weekly },
  ];
  const known = windows.filter((window) => window.usedPercent !== null).sort((a, b) => b.usedPercent! - a.usedPercent!);
  const percent = known[0] ? Math.floor(known[0].usedPercent!) : null;
  const level = percent === null ? 'unknown' : percent >= 100 ? 'full' : percent >= 80 ? 'high' : 'ok';
  const title = [
    account.email ? `${account.name} - ${account.email}` : account.name,
    ...windows.map((window) => {
      const reset = window.resetsAt === null ? '' : `, ${t('limit.resets', { time: clock(window.resetsAt, now, language) })}`;
      return `${window.name}: ${window.usedPercent === null ? t('limit.unknown') : percentText(Math.floor(window.usedPercent), language)}${reset}`;
    }),
  ].join('\n');
  const value = !account.signedIn ? t('account.signIn') : percent === null ? t('limit.unknown') : percentText(percent, language);
  return part(
    account.id,
    h(
      'button',
      {
        className: `chip limit ${level}${store.onlyAccount === account.id ? ' only' : ''}`,
        style: `--tag:${accountColor(account.id)}`,
        title,
        'aria-haspopup': 'menu',
        data: { focus: account.id },
        onClick: (event: MouseEvent) => {
          // The account as it is now, not as it was when this was drawn.
          const current = findAccount(account.id);
          if (current) openAccountCard(event.currentTarget as HTMLElement, current);
        },
      },
      h('span', { className: 'chip-dot' }),
      h('span', { className: 'chip-name' }, account.name),
      h('span', { className: 'limit-track' }, h('span', { className: 'limit-fill', style: `width:${percent ?? 0}%` })),
      h('span', { className: 'limit-value' }, value),
    ),
  );
}

function draw(): void {
  const now = Date.now();
  drawParts(news, updateBar().map((element, index) => part(String(index), element)));
  // A new version is news also for those who have turned the bar off.
  root.hidden = !store.app.settings.statusBar && !news.childElementCount;
  if (root.hidden) return;
  const waiting = waitingApprovals().length;
  const running = [...store.tabs.values()].filter((tab) => !tab.exited && findSession(tab.sessionKey)?.status === 'running').length;
  const session = findSession(focusedTab()?.sessionKey ?? null);
  const parts: Part[] = [
    { key: 'accounts', sign: '', build: () => accounts },
    part('space', h('span', { className: 'spacer' })),
    { key: 'news', sign: '', build: () => news },
  ];
  if (waiting) parts.push(part('waiting', h('button', { className: 'chip waiting inbox-button', onClick: toggleInbox }, t('inbox.button', { count: waiting }))));
  if (running) parts.push(part('running', h('span', { className: 'chip' }, pulseLine(), t('status.running', { count: running }))));
  if (session?.branch) parts.push(part('branch', h('span', { className: 'chip branch', title: session.cwd }, session.branch)));
  drawParts(accounts, store.app.accounts.map((account) => accountChip(account, now)));
  drawParts(root, parts);
}
const accounts = h('div', { className: 'chips' });

export const mountStatusBar = (): void => void onRender(draw);
