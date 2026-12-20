import type { Language } from '../shared/types';
import { t } from './store';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const percentText = (percent: number, language: Language): string =>
  new Intl.NumberFormat(language, { style: 'percent' }).format(percent / 100);

/** "840", "84k", "1.2M", written the way Claude Code does. */
export function tokenCount(tokens: number, language: Language): string {
  if (tokens < 1_000) return String(tokens);
  if (tokens < 999_500) return `${Math.round(tokens / 1_000)}k`;
  return `${new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(tokens / 1_000_000)}M`;
}

/** "5m", "3h", "2d", then a date. */
export function ago(time: number, now: number, language: Language): string {
  if (!time) return '';
  const elapsed = Math.max(0, now - time);
  if (elapsed < MINUTE) return t('time.now');
  const unit = (value: number, name: 'minute' | 'hour' | 'day') =>
    new Intl.NumberFormat(language, { style: 'unit', unit: name, unitDisplay: 'narrow' }).format(Math.floor(value));
  if (elapsed < HOUR) return unit(elapsed / MINUTE, 'minute');
  if (elapsed < DAY) return unit(elapsed / HOUR, 'hour');
  if (elapsed < 7 * DAY) return unit(elapsed / DAY, 'day');
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', ...(!sameYear && { year: '2-digit' }) }).format(time);
}

/** The time alone for today, with the weekday for later days. */
export function clock(time: number, now: number, language: Language): string {
  const today = new Date(time).toDateString() === new Date(now).toDateString();
  return new Intl.DateTimeFormat(language, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(!today && { weekday: 'short' }),
  }).format(time);
}
