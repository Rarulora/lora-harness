import { stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { Account } from '../../shared/types';
import { isRecord, readJson } from '../util/fs';

/** The few fields this app uses from Claude Code's own .claude.json. Nothing else is kept in memory. */
export interface ClaudeConfig {
  signedIn: boolean;
  /** Opaque id, used only to tell that two folders are signed in to the same account. */
  identity: string | null;
  email: string | null;
  cachedUsage: unknown;
}

/** Claude Code keeps .claude.json next to its default folder, but inside a custom one. */
export function configFilePath(account: Pick<Account, 'configDir' | 'isDefault'>): string {
  return account.isDefault
    ? join(dirname(account.configDir), `${basename(account.configDir)}.json`)
    : join(account.configDir, '.claude.json');
}

const missing: ClaudeConfig = { signedIn: false, identity: null, email: null, cachedUsage: null };

export class ClaudeConfigReader {
  private readonly cache = new Map<string, { stamp: string; config: ClaudeConfig }>();

  async read(account: Pick<Account, 'configDir' | 'isDefault'>): Promise<ClaudeConfig> {
    const path = configFilePath(account);
    const info = await stat(path).catch(() => null);
    if (!info) return missing;

    const stamp = `${info.mtimeMs}:${info.size}`;
    const cached = this.cache.get(path);
    if (cached?.stamp === stamp) return cached.config;

    const json = await readJson(path);
    // Claude Code may be halfway through a write. Keep the last good copy.
    if (!isRecord(json)) return cached?.config ?? missing;

    const login = isRecord(json.oauthAccount) ? json.oauthAccount : null;
    const config: ClaudeConfig = {
      signedIn: login !== null,
      identity: typeof login?.accountUuid === 'string' ? login.accountUuid : null,
      email: typeof login?.emailAddress === 'string' ? login.emailAddress : null,
      cachedUsage: json.cachedUsageUtilization ?? null,
    };
    this.cache.set(path, { stamp, config });
    return config;
  }
}
