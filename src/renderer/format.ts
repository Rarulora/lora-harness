import type { Language } from '../shared/types';
import { t } from './store';

/** Creating a formatter takes far longer than using one, and the list needs hundreds of values at a time. */
function cached<T>(create: (language: Language, options: string) => T): (language: Language, options: object) => T {
  const made = new Map<string, T>();
  return (language, options) => {
    const name = language + JSON.stringify(options);
    let formatter = made.get(name);
    if (formatter === undefined) made.set(name, (formatter = create(language, name.slice(language.length))));
    return formatter;
  };
}
const numbers = cached((language, options) => new Intl.NumberFormat(language, JSON.parse(options) as Intl.NumberFormatOptions));
const dates = cached((language, options) => new Intl.DateTimeFormat(language, JSON.parse(options) as Intl.DateTimeFormatOptions));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const percentText = (percent: number, language: Language): string =>
  numbers(language, { style: 'percent' }).format(percent / 100);

/** "840", "84k", "1.2M", written the way Claude Code does. */
export function tokenCount(tokens: number, language: Language): string {
  if (tokens < 1_000) return String(tokens);
  if (tokens < 999_500) return `${Math.round(tokens / 1_000)}k`;
  return `${numbers(language, { maximumFractionDigits: 1 }).format(tokens / 1_000_000)}M`;
}

/** "840 kB", "1.2 MB". */
export function fileSize(bytes: number, language: Language): string {
  const [value, unit] = bytes < 1_000 ? [bytes, 'byte'] : bytes < 999_500 ? [bytes / 1_000, 'kilobyte'] : [bytes / 1_000_000, 'megabyte'];
  return numbers(language, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: value < 10 ? 1 : 0 }).format(value);
}

/** "5m", "3h", "2d", then a date. The shortest Turkish units are single letters that mean something else, so it writes "5 dk". */
export function ago(time: number, now: number, language: Language): string {
  if (!time) return '';
  const elapsed = Math.max(0, now - time);
  if (elapsed < MINUTE) return t('time.now');
  const unit = (value: number, name: 'minute' | 'hour' | 'day') =>
    numbers(language, { style: 'unit', unit: name, unitDisplay: language === 'tr' ? 'short' : 'narrow' }).format(Math.floor(value)).replace(/\.$/, '');
  if (elapsed < HOUR) return unit(elapsed / MINUTE, 'minute');
  if (elapsed < DAY) return unit(elapsed / HOUR, 'hour');
  if (elapsed < 7 * DAY) return unit(elapsed / DAY, 'day');
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear();
  return dates(language, { day: 'numeric', month: 'short', ...(!sameYear && { year: '2-digit' }) }).format(time);
}

/** The time alone for today, with the weekday for later days. */
export function clock(time: number, now: number, language: Language): string {
  const today = new Date(time).toDateString() === new Date(now).toDateString();
  return dates(language, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(!today && { weekday: 'short' }),
  }).format(time);
}
