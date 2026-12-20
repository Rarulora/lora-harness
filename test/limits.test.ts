import { describe, expect, it, vi } from 'vitest';
import { parseCachedUsage, parseStatusline, parseUsageText } from '../src/main/limits/parse';
import { LimitsService } from '../src/main/limits/service';
import { isLimitReached, limitsAt, suggestAccount, unknownLimits } from '../src/shared/limits';
import type { Account, AccountLimits, AccountView } from '../src/shared/types';

const NOW = Date.parse('2030-01-01T12:00:00Z');
const LATER = NOW + 3_600_000;

const limits = (five: number | null, week: number | null, resetsAt = LATER): AccountLimits => ({
  fiveHour: { usedPercent: five, resetsAt: five === null ? null : resetsAt },
  weekly: { usedPercent: week, resetsAt: week === null ? null : LATER },
  updatedAt: NOW,
  source: 'usage',
});
const account = (id: string, reading: AccountLimits, signedIn = true): AccountView => ({
  id,
  name: id,
  configDir: id,
  isDefault: false,
  signedIn,
  email: null,
  limits: reading,
});

describe('reading limits', () => {
  it('reads the statusline payload', () => {
    const payload = { rate_limits: { five_hour: { used_percentage: 23.5, resets_at: LATER / 1000 } } };
    expect(parseStatusline(payload, NOW)).toEqual({
      fiveHour: { usedPercent: 23.5, resetsAt: LATER },
      weekly: { usedPercent: null, resetsAt: null },
      updatedAt: NOW,
      source: 'statusline',
    });
    expect(parseStatusline({ session_id: 'x' }, NOW)).toBeNull();
  });

  it('reads the copy saved by /usage, but not one that belongs to another login', () => {
    const cached = {
      fetchedAtMs: NOW,
      accountUuid: 'me',
      utilization: {
        five_hour: { utilization: 100, resets_at: '2030-01-01T13:00:00+00:00' },
        seven_day: { utilization: 0, resets_at: null },
      },
    };
    expect(parseCachedUsage(cached, 'me')).toMatchObject({
      fiveHour: { usedPercent: 100, resetsAt: LATER },
      weekly: { usedPercent: 0, resetsAt: null },
    });
    expect(parseCachedUsage(cached, 'someone else')).toBeNull();
    expect(parseCachedUsage(null, 'me')).toBeNull();
  });

  it('reads only percentages from the /usage text', () => {
    const text = 'Current session: 72% used · resets 4:40pm\nCurrent week (all models): 8% used · resets Sunday';
    expect(parseUsageText(text, NOW)).toMatchObject({
      fiveHour: { usedPercent: 72, resetsAt: null },
      weekly: { usedPercent: 8, resetsAt: null },
    });
    expect(parseUsageText('API usage billing', NOW)).toBeNull();
  });

  it('treats a window that has reset as unknown', () => {
    expect(limitsAt(limits(100, 10, NOW - 1), NOW).fiveHour).toEqual({ usedPercent: null, resetsAt: null });
    expect(isLimitReached(limits(100, 10, NOW - 1), NOW)).toBe(false);
  });
});

describe('suggestAccount', () => {
  const full = account('full', limits(100, 40));

  it('suggests the account with the most room in its tighter window', () => {
    const accounts = [full, account('busy', limits(10, 90)), account('free', limits(50, 20))];
    expect(suggestAccount(accounts, 'full', NOW)?.id).toBe('free');
  });

  it('says nothing while the chosen account has room', () => {
    expect(suggestAccount([account('a', limits(99, 5)), account('b', limits(0, 0))], 'a', NOW)).toBeNull();
  });

  it('never suggests unknown, full or signed-out accounts', () => {
    const accounts = [full, account('unknown', unknownLimits()), account('other', limits(5, 100)), account('out', limits(0, 0), false)];
    expect(suggestAccount(accounts, 'full', NOW)).toBeNull();
  });
});

describe('LimitsService', () => {
  const one: Account = { id: 'one', name: 'one', configDir: 'one', isDefault: false };
  const create = (runUsage = vi.fn(async (): Promise<string | null> => null)) => {
    const service = new LimitsService({
      accounts: () => [one],
      readConfig: async () => ({ signedIn: true, identity: 'me', email: null, cachedUsage: null }),
      runUsage,
      onChange: () => undefined,
    });
    return { service, runUsage };
  };
  const payload = (used: number) => ({ rate_limits: { five_hour: { used_percentage: used, resets_at: LATER / 1000 } } });

  it('does not count a repeated statusline as a new reading', () => {
    vi.useFakeTimers({ now: NOW });
    const { service } = create();
    service.applyStatusline('one', 'tab', payload(10));
    vi.setSystemTime(NOW + 60_000);
    service.applyStatusline('one', 'tab', payload(10));
    expect(service.get('one').updatedAt).toBe(NOW);
    service.applyStatusline('one', 'tab', payload(11));
    expect(service.get('one').updatedAt).toBe(NOW + 60_000);
    vi.useRealTimers();
  });

  it('falls back to the text when Claude Code saved no copy, and stays unknown when the command fails', async () => {
    const { service } = create(vi.fn(async () => 'Current session: 5% used'));
    await service.refresh(one);
    expect(service.get('one').fiveHour.usedPercent).toBe(5);

    const failing = create().service;
    await failing.refresh(one);
    expect(failing.get('one')).toEqual(unknownLimits());
  });
});
