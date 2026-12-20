import { isLimitReached, limitsAt } from '../shared/limits';
import type { AccountView, LimitWindow } from '../shared/types';
import { h } from './dom';
import { clock } from './format';
import { store, t } from './store';

const level = (percent: number) => (percent >= 100 ? 'full' : percent >= 80 ? 'high' : 'ok');

function bar(label: string, longLabel: string, window: LimitWindow, now: number, compact: boolean): HTMLElement {
  const { language } = store.app.settings;
  const percent = window.usedPercent === null ? null : Math.floor(window.usedPercent);
  const reset = window.resetsAt === null ? t('limit.resetUnknown') : t('limit.resets', { time: clock(window.resetsAt, now, language) });
  const value = percent === null ? t('limit.unknown') : new Intl.NumberFormat(language, { style: 'percent' }).format(percent / 100);
  return h(
    'div',
    { className: `limit ${percent === null ? 'unknown' : level(percent)}` },
    h('span', { className: 'limit-label' }, label),
    h(
      'span',
      {
        className: 'limit-track',
        role: 'meter',
        'aria-label': longLabel,
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': percent ?? undefined,
        'aria-valuetext': `${value}, ${reset}`,
      },
      h('span', { className: 'limit-fill', style: `width:${percent ?? 0}%` }),
    ),
    h('span', { className: 'limit-value' }, value),
    !compact && h('span', { className: 'limit-reset' }, percent === null ? '' : reset),
  );
}

/** The 5-hour and weekly bars of an account. What Claude Code has not reported reads "unknown". */
export function limitBars(account: AccountView, now: number, compact = false): HTMLElement {
  const { language } = store.app.settings;
  const limits = limitsAt(account.limits, now);
  const time = limits.updatedAt === null ? '' : clock(limits.updatedAt, now, language);
  const source =
    limits.source === null ? t('limit.sourceNone') : t(limits.source === 'statusline' ? 'limit.sourceStatusline' : 'limit.sourceUsage', { time });
  return h(
    'div',
    { className: `limits${compact ? ' compact' : ''}${isLimitReached(account.limits, now) ? ' reached' : ''}`, title: source },
    bar(t('limit.fiveHour'), t('limit.fiveHourLong'), limits.fiveHour, now, compact),
    bar(t('limit.weekly'), t('limit.weeklyLong'), limits.weekly, now, compact),
  );
}
