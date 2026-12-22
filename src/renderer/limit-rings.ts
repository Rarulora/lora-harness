import { limitsAt } from '../shared/limits';
import type { AccountView, LimitWindow } from '../shared/types';
import { h, svg } from './dom';
import { clock, percentText } from './format';
import { countUp, motion } from './motion';
import { store, t } from './store';

const level = (percent: number | null) => (percent === null ? 'unknown' : percent >= 100 ? 'full' : percent >= 80 ? 'high' : 'ok');
/** How full each ring was drawn last, so that it goes on from there. */
const drawn = new Map<string, number>();

/** The rings fill from empty the next time they are drawn. */
export const emptyRings = (): void => drawn.clear();

const floor = (window: LimitWindow) => (window.usedPercent === null ? null : Math.floor(window.usedPercent));

/** Two rings: the 5 hours outside, the week inside. What Claude Code has not reported stays dashed. */
export function limitRings(account: AccountView, now: number): HTMLElement {
  const { language } = store.app.settings;
  const { fiveHour, weekly } = limitsAt(account.limits, now);
  const windows = [
    { id: 'five', radius: 42, short: t('limit.fiveHour'), long: t('limit.fiveHourLong'), percent: floor(fiveHour), resetsAt: fiveHour.resetsAt },
    { id: 'week', radius: 31, short: t('limit.weekly'), long: t('limit.weeklyLong'), percent: floor(weekly), resetsAt: weekly.resetsAt },
  ];
  const fills: [SVGElement, number][] = [];
  const parts = windows.flatMap(({ id, radius, percent }) => {
    const ring = { cx: 50, cy: 50, r: radius, pathLength: 100 };
    const track = svg('circle', { ...ring, class: `ring-track ${level(percent)}` });
    if (percent === null) return [track];
    const name = `${account.id}:${id}`;
    const left = (value: number) => 100 - Math.min(100, value);
    const fill = svg('circle', { ...ring, class: `ring-fill ${level(percent)}`, style: `stroke-dashoffset:${left(motion() === 'showy' ? (drawn.get(name) ?? 0) : percent)}` });
    fills.push([fill, left(percent)]);
    // A round end would leave a dot where nothing is used.
    if (percent === 0) fill.classList.add('zero');
    drawn.set(name, percent);
    return [track, fill];
  });
  const known = windows.map(({ percent }) => percent).filter((percent) => percent !== null);
  const most = known.length ? Math.max(...known) : null;
  const value = h('span', { className: `ring-value ${level(most)}` }, '?');
  if (most !== null) countUp(value, most, (percent) => percentText(percent, language), motion() === 'showy' && !drawn.has(`${account.id}:shown`) ? 0 : most);
  drawn.set(`${account.id}:shown`, 1);
  // The new length is set after the old one has been on the screen, so the ring moves between them.
  requestAnimationFrame(() => requestAnimationFrame(() => fills.forEach(([fill, offset]) => (fill.style.strokeDashoffset = String(offset)))));
  return h(
    'div',
    { className: 'rings' },
    h('div', { className: 'ring', 'aria-hidden': 'true' }, svg('svg', { viewBox: '0 0 100 100' }, ...parts), value),
    h(
      'dl',
      {},
      ...windows.map(({ short, long, percent, resetsAt }) => {
        const text = percent === null ? t('limit.unknown') : percentText(percent, language);
        const reset = percent === null ? '' : resetsAt === null ? t('limit.resetUnknown') : t('limit.resets', { time: clock(resetsAt, now, language) });
        return h('div', { className: `ring-line ${level(percent)}`, title: long }, h('dt', { 'aria-label': long }, short), h('dd', {}, text), h('dd', { className: 'dim' }, reset));
      }),
    ),
  );
}
