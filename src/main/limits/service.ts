import type { Account, AccountLimits } from '../../shared/types';
import { unknownLimits } from '../../shared/limits';
import type { ClaudeConfig } from '../accounts/config-file';
import { parseCachedUsage, parseStatusline, parseUsageText } from './parse';

const TICK_MS = 5_000;
const REFRESH_AFTER_MS = 5 * 60_000;
const RETRY_AFTER_MS = 2 * 60_000;

export interface LimitsDependencies {
  accounts(): Account[];
  readConfig(account: Account): Promise<ClaudeConfig>;
  runUsage(account: Account): Promise<string | null>;
  onChange(): void;
}

/**
 * Keeps the newest limit reading of each account. Open sessions report theirs through the statusline;
 * accounts without a recent report are refreshed with Claude Code's own /usage command.
 */
export class LimitsService {
  private readonly readings = new Map<string, AccountLimits>();
  private readonly lastAttempt = new Map<string, number>();
  private readonly lastStatusline = new Map<string, string>();
  private readonly identities = new Map<string, string | null>();
  private queue: Promise<void> = Promise.resolve();
  private readonly queued = new Set<string>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly dependencies: LimitsDependencies) {}

  start(): void {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  get(accountId: string): AccountLimits {
    return this.readings.get(accountId) ?? unknownLimits();
  }

  /** Takes a statusline payload from an open session. */
  applyStatusline(accountId: string, tabId: string, payload: unknown): void {
    const reading = parseStatusline(payload, Date.now());
    if (!reading) return;
    // An idle session repeats its last numbers on every redraw. They are not a new reading.
    const fingerprint = JSON.stringify([reading.fiveHour, reading.weekly]);
    if (this.lastStatusline.get(tabId) === fingerprint) return;
    this.lastStatusline.set(tabId, fingerprint);
    this.store(accountId, reading);
  }

  forgetTab(tabId: string): void {
    this.lastStatusline.delete(tabId);
  }

  /** Runs /usage now, one account at a time. */
  refresh(account: Account): Promise<void> {
    if (this.queued.has(account.id)) return this.queue;
    this.queued.add(account.id);
    this.queue = this.queue.then(async () => {
      const startedAt = Date.now();
      this.lastAttempt.set(account.id, startedAt);
      const text = await this.dependencies.runUsage(account).catch(() => null);
      this.queued.delete(account.id);
      await this.readSaved(account);
      // Claude Code may answer from a copy that is up to a minute old.
      const saved = (this.get(account.id).updatedAt ?? 0) >= startedAt - 60_000;
      if (text !== null && !saved) {
        const reading = parseUsageText(text, Date.now());
        if (reading) this.store(account.id, reading);
      }
    });
    return this.queue;
  }

  /** Adopts the copy Claude Code saved, if it is newer than what is known. */
  private async readSaved(account: Account): Promise<void> {
    const config = await this.dependencies.readConfig(account);
    const known = this.identities.get(account.id);
    this.identities.set(account.id, config.identity);
    if (known !== undefined && known !== config.identity) {
      this.readings.delete(account.id);
      this.lastAttempt.delete(account.id);
      this.dependencies.onChange();
    }
    const reading = parseCachedUsage(config.cachedUsage, config.identity);
    if (!reading || (reading.updatedAt ?? 0) <= (this.get(account.id).updatedAt ?? 0)) return;
    this.store(account.id, reading);
  }

  private store(accountId: string, reading: AccountLimits): void {
    const identity = this.identities.get(accountId);
    // Two folders can be signed in to the same account, which has one set of limits.
    for (const account of this.dependencies.accounts()) {
      if (account.id === accountId || (identity && this.identities.get(account.id) === identity)) {
        this.readings.set(account.id, reading);
      }
    }
    this.dependencies.onChange();
  }

  private async tick(): Promise<void> {
    for (const account of this.dependencies.accounts()) {
      await this.readSaved(account);
      if (!this.identities.get(account.id)) continue;
      const now = Date.now();
      if (now - (this.lastAttempt.get(account.id) ?? 0) < RETRY_AFTER_MS) continue;
      const { updatedAt, fiveHour, weekly } = this.get(account.id);
      const expired = [fiveHour, weekly].some((window) => window.resetsAt !== null && window.resetsAt <= now);
      if (expired || now - (updatedAt ?? 0) > REFRESH_AFTER_MS) void this.refresh(account);
    }
  }
}
