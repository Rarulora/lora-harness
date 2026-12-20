import type { AccountLimits, AccountView, LimitWindow } from './types';

export const FULL_PERCENT = 100;

export const unknownWindow = (): LimitWindow => ({ usedPercent: null, resetsAt: null });

export const unknownLimits = (): AccountLimits => ({
  fiveHour: unknownWindow(),
  weekly: unknownWindow(),
  updatedAt: null,
  source: null,
});

/** A reading whose window has already reset says nothing about the new window. */
export function windowAt(window: LimitWindow, now: number): LimitWindow {
  return window.resetsAt !== null && window.resetsAt <= now ? unknownWindow() : window;
}

export function limitsAt(limits: AccountLimits, now: number): AccountLimits {
  return { ...limits, fiveHour: windowAt(limits.fiveHour, now), weekly: windowAt(limits.weekly, now) };
}

const isFullWindow = (window: LimitWindow) => window.usedPercent !== null && window.usedPercent >= FULL_PERCENT;

export function isLimitReached(limits: AccountLimits, now: number): boolean {
  const current = limitsAt(limits, now);
  return isFullWindow(current.fiveHour) || isFullWindow(current.weekly);
}

/**
 * The account to suggest when `accountId` has no room left: signed in, both windows known, not full,
 * and the most room in its tighter window. Null when the current account is fine or nothing is known to be free.
 */
export function suggestAccount(accounts: AccountView[], accountId: string, now: number): AccountView | null {
  const current = accounts.find((account) => account.id === accountId);
  if (!current || !isLimitReached(current.limits, now)) return null;

  let best: AccountView | null = null;
  let bestUsed = FULL_PERCENT;
  for (const account of accounts) {
    if (account.id === accountId || !account.signedIn) continue;
    const { fiveHour, weekly } = limitsAt(account.limits, now);
    if (fiveHour.usedPercent === null || weekly.usedPercent === null) continue;
    const used = Math.max(fiveHour.usedPercent, weekly.usedPercent);
    if (used < bestUsed) {
      best = account;
      bestUsed = used;
    }
  }
  return best;
}
