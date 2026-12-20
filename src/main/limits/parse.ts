import type { AccountLimits, LimitWindow } from '../../shared/types';
import { unknownWindow } from '../../shared/limits';
import { isRecord } from '../util/fs';

const percent = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null;

/**
 * The documented `rate_limits` object that Claude Code passes to a statusline command.
 * It is absent before the first response and for logins without a subscription.
 */
export function parseStatusline(payload: unknown, now: number): AccountLimits | null {
  if (!isRecord(payload) || !isRecord(payload.rate_limits)) return null;
  const read = (value: unknown): LimitWindow =>
    isRecord(value)
      ? {
          usedPercent: percent(value.used_percentage),
          resetsAt: typeof value.resets_at === 'number' ? value.resets_at * 1000 : null,
        }
      : unknownWindow();
  const fiveHour = read(payload.rate_limits.five_hour);
  const weekly = read(payload.rate_limits.seven_day);
  if (fiveHour.usedPercent === null && weekly.usedPercent === null) return null;
  return { fiveHour, weekly, updatedAt: now, source: 'statusline' };
}

/** The copy of the last /usage answer that Claude Code saves in its .claude.json. */
export function parseCachedUsage(cached: unknown, identity: string | null): AccountLimits | null {
  if (!isRecord(cached) || typeof cached.fetchedAtMs !== 'number' || !isRecord(cached.utilization)) return null;
  // After a change of login the file can still hold the previous account's numbers.
  if (identity && typeof cached.accountUuid === 'string' && cached.accountUuid !== identity) return null;
  const read = (value: unknown): LimitWindow => {
    if (!isRecord(value)) return unknownWindow();
    const resetsAt = typeof value.resets_at === 'string' ? Date.parse(value.resets_at) : Number.NaN;
    return { usedPercent: percent(value.utilization), resetsAt: Number.isNaN(resetsAt) ? null : resetsAt };
  };
  return {
    fiveHour: read(cached.utilization.five_hour),
    weekly: read(cached.utilization.seven_day),
    updatedAt: cached.fetchedAtMs,
    source: 'usage',
  };
}

/**
 * The text of `claude -p /usage`, for versions that do not save a structured copy. Only the percentages
 * are read: the reset time is written for people and is left unknown.
 */
export function parseUsageText(text: string, now: number): AccountLimits | null {
  const read = (label: RegExp): LimitWindow => {
    const match = label.exec(text);
    return { usedPercent: match ? percent(Number(match[1])) : null, resetsAt: null };
  };
  const fiveHour = read(/^Current session:\s*(\d+(?:\.\d+)?)% used/m);
  const weekly = read(/^Current week \(all models\):\s*(\d+(?:\.\d+)?)% used/m);
  if (fiveHour.usedPercent === null && weekly.usedPercent === null) return null;
  return { fiveHour, weekly, updatedAt: now, source: 'usage' };
}
