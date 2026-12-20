import type { MessageKey } from '../i18n';
import type { SessionStatus, TimelineSpan } from '../shared/types';
import { accountTag } from './account-label';
import { h } from './dom';
import { clock } from './format';
import { findSession, sessionTitle, store, t } from './store';

const HOUR = 3_600_000;
const DAYS = 7;
const REFRESH_MS = 10_000;
const LABELS: Record<SessionStatus, MessageKey> = { running: 'day.running', waiting: 'day.waiting', done: 'day.idle' };

export function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return t('duration.minutes', { minutes });
  return t('duration.hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

/** The start of the day `offset` days before today, in local time. */
function dayStart(offset: number): number {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - offset);
  return date.getTime();
}

const accountOf = (key: string) => key.slice(0, key.lastIndexOf(':'));

function hourFloor(time: number): number {
  const date = new Date(time);
  date.setMinutes(0, 0, 0);
  return date.getTime();
}

/** A colored strip per session: when it worked, when it waited for the user, when it sat idle. */
export async function openDayStrip(): Promise<void> {
  if (document.querySelector('dialog.daystrip')) return;
  const before = document.activeElement as HTMLElement | null;
  let spans: TimelineSpan[] = await window.lora.getTimeline();
  let offset = 0;
  const days = h('div', { className: 'day-tabs', role: 'tablist' });
  const body = h('div', { className: 'day-body' });
  const close = h('button', { type: 'button', className: 'primary', onClick: () => dialog.close() }, t('common.close'));
  const dialog = h('dialog', { className: 'wide daystrip' }, h('h2', {}, t('day.title')), days, body, h('div', { className: 'actions' }, close));

  const draw = () => {
    const { language } = store.app.settings;
    const now = Date.now();
    const weekday = new Intl.DateTimeFormat(language, { weekday: 'short', day: 'numeric' });
    days.replaceChildren(
      ...Array.from({ length: DAYS }, (_, index) => {
        const ago = DAYS - 1 - index;
        return h(
          'button',
          {
            type: 'button',
            role: 'tab',
            'aria-selected': String(ago === offset),
            onClick: () => {
              offset = ago;
              draw();
            },
          },
          ago === 0 ? t('day.today') : weekday.format(dayStart(ago)),
        );
      }),
    );

    const start = dayStart(offset);
    const end = Math.min(dayStart(offset - 1), now);
    const clipped = spans
      .filter((span) => span.to > start && span.from < end)
      .map((span) => ({ ...span, from: Math.max(span.from, start), to: Math.min(span.to, end) }));
    if (!clipped.length) return body.replaceChildren(h('p', { className: 'empty' }, t('day.empty')));

    const from = hourFloor(Math.min(...clipped.map((span) => span.from)));
    let to = hourFloor(Math.max(...clipped.map((span) => span.to)) + HOUR - 1);
    to = Math.max(to, from + 3 * HOUR);
    const x = (time: number) => ((time - from) / (to - from)) * 100;

    const rows = new Map<string, typeof clipped>();
    for (const span of clipped.sort((a, b) => a.from - b.from)) rows.set(span.key, [...(rows.get(span.key) ?? []), span]);
    const total = (status: SessionStatus) => clipped.filter((span) => span.status === status).reduce((sum, span) => sum + span.to - span.from, 0);
    const longest = Math.max(0, ...clipped.filter((span) => span.status === 'waiting').map((span) => span.to - span.from));

    const hours = (to - from) / HOUR;
    const step = hours > 12 ? 2 : 1;
    const ticks = Array.from({ length: Math.floor(hours / step) + 1 }, (_, index) => from + index * step * HOUR);
    const legend = (status: SessionStatus) => h('span', { className: 'day-legend' }, h('span', { className: `day-seg ${status}` }), t(LABELS[status]));

    body.replaceChildren(
      h('p', { className: 'day-summary' }, t('day.summary', { running: duration(total('running')), waiting: duration(total('waiting')), longest: duration(longest) })),
      h('div', { className: 'day-legends' }, legend('running'), legend('waiting'), legend('done')),
      h(
        'div',
        { className: 'day-grid' },
        h('div', { className: 'day-axis' }, ...ticks.map((time) => h('span', { style: `left:${x(time)}%` }, clock(time, time, language)))),
        ...[...rows].map(([key, own]) => {
          const session = findSession(key);
          return h(
            'div',
            { className: 'day-row' },
            h('div', { className: 'day-label', title: sessionTitle(session) }, h('span', { className: 'title' }, sessionTitle(session)), accountTag(accountOf(key))),
            h(
              'div',
              { className: 'day-track' },
              ...own.map((span) => {
                const text = `${t(LABELS[span.status])} ${clock(span.from, span.from, language)}–${clock(span.to, span.to, language)} · ${duration(span.to - span.from)}`;
                return h('span', { className: `day-seg ${span.status}`, style: `left:${x(span.from)}%;width:${x(span.to) - x(span.from)}%`, title: text, 'aria-label': text });
              }),
            ),
          );
        }),
      ),
    );
  };

  const timer = window.setInterval(async () => {
    spans = await window.lora.getTimeline();
    if (dialog.open) draw();
  }, REFRESH_MS);
  dialog.addEventListener('close', () => {
    clearInterval(timer);
    dialog.remove();
    if (before?.isConnected) before.focus();
  });
  dialog.addEventListener('pointerdown', (event) => event.target === dialog && dialog.close());
  document.body.append(dialog);
  draw();
  dialog.showModal();
  close.focus();
}
