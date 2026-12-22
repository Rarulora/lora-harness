import { folderName } from '../shared/text';
import type { ActivityView } from '../shared/types';
import { h } from './dom';
import { countUp, motion } from './motion';
import { store, t } from './store';

const WEEKS = 53;
const PROJECTS = 7;
const READ_AGAIN_MS = 700;

const two = (value: number) => String(value).padStart(2, '0');
const nameOf = (date: Date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
/** Counted in calendar days, because a day can have 23 or 25 hours. */
const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** The days up to today, from a Monday on. */
function calendar(): Date[] {
  const today = new Date();
  const monday = addDays(today, -((today.getDay() + 6) % 7) - (WEEKS - 1) * 7);
  const days: Date[] = [];
  for (let day = monday; nameOf(day) <= nameOf(today); day = addDays(day, 1)) days.push(day);
  return days;
}

/** The longest row of days with messages, and the one that still goes on. A day that has only begun does not end it. */
function streaks(days: Date[], totals: Map<string, number>): { current: number; longest: number } {
  let row = 0;
  let longest = 0;
  let current = 0;
  for (const [index, day] of days.entries()) {
    if (totals.get(nameOf(day))) longest = Math.max(longest, ++row);
    else if (index < days.length - 1) row = 0;
    current = row;
  }
  return { current, longest };
}

/** The counts at which a day gets the next stronger color, so that a few very long days do not make the rest look empty. */
function steps(totals: Map<string, number>): number[] {
  const counts = [...totals.values()].sort((a, b) => a - b);
  return [0.25, 0.5, 0.75].map((part) => counts[Math.floor(counts.length * part)] ?? 1);
}

/** A year of days: how much the user wrote on each, and in which projects. */
export async function openActivity(): Promise<void> {
  if (document.querySelector('dialog.activity')) return;
  const before = document.activeElement as HTMLElement | null;
  const { language } = store.app.settings;
  const days = calendar();
  let view: ActivityView = { counts: [], pending: 0 };
  let project: string | null = null;
  let chosen = days.length - 1;
  let shown: number[] = [];
  let timer = 0;

  const full = new Intl.DateTimeFormat(language, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const month = new Intl.DateTimeFormat(language, { month: 'short' });
  const weekday = new Intl.DateTimeFormat(language, { weekday: 'short' });
  const number = new Intl.NumberFormat(language);

  const cells = days.map((_, index) => {
    const cell = h('span', { className: 'activity-day', data: { index } });
    cell.style.setProperty('--wait', `${Math.floor(index / 7) * 14 + (index % 7) * 12}ms`);
    return cell;
  });
  const grid = h('div', { className: 'activity-days', tabIndex: 0, role: 'application', 'aria-label': t('activity.title'), 'aria-describedby': 'activity-detail' }, ...cells);
  let named = 0;
  const months = h(
    'div',
    { className: 'activity-months', 'aria-hidden': 'true' },
    ...days
      .map((day, index) => ({ day, week: Math.floor(index / 7) }))
      .filter(({ day, week }) => {
        // The first name needs room before the second one.
        if (day.getDate() !== 1 || week > WEEKS - 3 || (named && week - named < 3)) return false;
        named = week;
        return true;
      })
      .map(({ day, week }) => h('span', { style: `grid-column:${week + 1}` }, month.format(day))),
  );
  const names = h('div', { className: 'activity-names', 'aria-hidden': 'true' }, ...[0, 2, 4].map((index) => h('span', { style: `grid-row:${index + 1}` }, weekday.format(days[index]!))));
  const status = h('p', { className: 'dim', role: 'status' });
  const detail = h('p', { id: 'activity-detail', className: 'activity-detail', 'aria-live': 'polite' });
  const values = [h('strong'), h('strong'), h('strong'), h('strong')];
  const figures = h(
    'dl',
    { className: 'activity-figures' },
    ...(['activity.total', 'activity.current', 'activity.longest', 'activity.busiest'] as const).map((key, index) => h('div', {}, h('dt', {}, t(key)), h('dd', {}, values[index]!))),
  );
  const projects = h('div', { className: 'activity-projects' });
  const scroller = h('div', { className: 'activity-map' }, names, months, grid);

  const totalsOf = (only: string | null) => {
    const totals = new Map<string, number>();
    for (const count of view.counts) if (only === null || count.project === only) totals.set(count.day, (totals.get(count.day) ?? 0) + count.count);
    return totals;
  };

  function showDay(): void {
    const name = nameOf(days[chosen]!);
    const own = view.counts.filter((count) => count.day === name && (project === null || count.project === project)).sort((a, b) => b.count - a.count);
    const total = own.reduce((sum, { count }) => sum + count, 0);
    const parts = own.slice(0, 4).map((count) => `${folderName(count.project)} ${number.format(count.count)}`);
    detail.replaceChildren(h('strong', {}, full.format(days[chosen]!)), ' · ', total ? `${t('activity.messages', { count: number.format(total) })}${project === null ? `: ${parts.join(', ')}` : ''}` : t('activity.none'));
    for (const [index, cell] of cells.entries()) cell.classList.toggle('chosen', index === chosen);
  }

  function draw(): void {
    const totals = totalsOf(project);
    const [low, middle, high] = steps(totals) as [number, number, number];
    for (const [index, cell] of cells.entries()) {
      const count = totals.get(nameOf(days[index]!)) ?? 0;
      cell.dataset.level = String(!count ? 0 : count > high ? 4 : count > middle ? 3 : count > low ? 2 : 1);
    }
    const first = nameOf(days[0]!);
    const inYear = [...totals].filter(([day]) => day >= first);
    const { current, longest } = streaks(days, totals);
    const busiest = inYear.sort((a, b) => b[1] - a[1])[0];
    const next = [inYear.reduce((sum, [, count]) => sum + count, 0), current, longest];
    for (const [index, value] of next.entries()) {
      if (shown[index] === value) continue;
      countUp(values[index]!, value, (now) => number.format(now), shown[index] ?? 0);
    }
    shown = next;
    values[3]!.textContent = busiest ? new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short' }).format(days.find((day) => nameOf(day) === busiest[0])!) : '-';

    const byProject = new Map<string, number>();
    for (const count of view.counts) if (count.day >= first) byProject.set(count.project, (byProject.get(count.project) ?? 0) + count.count);
    const listed = [...byProject].sort((a, b) => b[1] - a[1]).slice(0, PROJECTS);
    const focused = projects.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.project : undefined;
    projects.replaceChildren(
      ...listed.map(([cwd, count]) =>
        h(
          'button',
          {
            type: 'button',
            title: cwd,
            data: { project: cwd },
            'aria-pressed': String(project === cwd),
            onClick: () => {
              project = project === cwd ? null : cwd;
              draw();
            },
          },
          h('span', { className: 'title' }, folderName(cwd)),
          h('span', { className: 'activity-bar' }, h('span', { style: `transform:scaleX(${count / listed[0]![1]})` })),
          h('span', { className: 'dim' }, number.format(count)),
        ),
      ),
    );
    if (focused) [...projects.querySelectorAll<HTMLElement>('button')].find((button) => button.dataset.project === focused)?.focus();
    status.textContent = view.pending || store.app.indexing ? t('activity.reading', { count: view.pending }) : view.counts.length ? t('activity.hint') : t('activity.empty');
    showDay();
  }

  async function read(): Promise<void> {
    const next = await window.lora.getActivity();
    if (!dialog.isConnected) return;
    view = next;
    draw();
    // The numbers of a session that is being worked in keep changing, but nobody waits for those.
    if (view.pending || store.app.indexing) timer = window.setTimeout(() => void read(), READ_AGAIN_MS);
  }

  const pick = (event: Event) => {
    const { index } = (event.target as HTMLElement).dataset;
    if (index === undefined || Number(index) === chosen) return;
    chosen = Number(index);
    showDay();
  };
  grid.addEventListener('pointerover', pick);
  grid.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    chosen = Math.min(days.length - 1, Math.max(0, chosen + step));
    cells[chosen]!.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    showDay();
  });

  const close = h('button', { type: 'button', className: 'primary', onClick: () => dialog.close() }, t('common.close'));
  const levels = h('span', { className: 'activity-scale', 'aria-hidden': 'true' }, t('activity.less'), ...[0, 1, 2, 3, 4].map((level) => h('span', { className: 'activity-day', data: { level } })), t('activity.more'));
  const dialog = h('dialog', { className: 'wide activity' }, h('h2', {}, t('activity.title')), figures, scroller, h('div', { className: 'activity-foot' }, detail, levels), h('h3', {}, t('home.projects')), projects, status, h('div', { className: 'actions' }, close));
  dialog.addEventListener('close', () => {
    clearTimeout(timer);
    dialog.remove();
    if (before?.isConnected) before.focus();
  });
  dialog.addEventListener('pointerdown', (event) => event.target === dialog && dialog.close());
  document.body.append(dialog);
  dialog.showModal();
  close.focus();
  // On a narrow window the newest days are the ones to see.
  scroller.scrollLeft = scroller.scrollWidth;
  if (motion() === 'showy') {
    grid.classList.add('appearing');
    setTimeout(() => grid.classList.remove('appearing'), 1_500);
  }
  await read();
}
