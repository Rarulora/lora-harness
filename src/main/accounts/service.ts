import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Account } from '../../shared/types';
import { JsonStore } from '../util/json-store';
import type { DiscoveredAccount } from './discovery';

interface StoredAccounts {
  /** False until the first launch has looked for existing accounts. */
  discovered: boolean;
  accounts: Account[];
}

const samePath = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase();

/** The list of accounts. It stores names and folders only; logins stay inside Claude Code's own files. */
export class AccountService {
  private readonly store: JsonStore<StoredAccounts>;

  constructor(
    storePath: string,
    /** New account folders are created here. */
    private readonly accountsRoot: string,
    private readonly home: string,
  ) {
    this.store = new JsonStore<StoredAccounts>(storePath, { discovered: false, accounts: [] });
  }

  get needsDiscovery(): boolean {
    return !this.store.get().discovered;
  }

  list(): Account[] {
    return [...this.store.get().accounts];
  }

  find(id: string): Account | undefined {
    return this.store.get().accounts.find((account) => account.id === id);
  }

  /** Adds folders that are not in the list yet and returns how many were new. */
  addDiscovered(found: DiscoveredAccount[]): number {
    const accounts = this.list();
    let added = 0;
    for (const item of found) {
      if (accounts.some((account) => samePath(account.configDir, item.configDir))) continue;
      accounts.push({ id: randomUUID(), ...item });
      added++;
    }
    this.store.set({ discovered: true, accounts });
    return added;
  }

  /** Creates an empty config folder. Claude Code fills it when the user signs in. */
  async create(name: string): Promise<Account> {
    const id = randomUUID();
    const configDir = join(this.accountsRoot, id);
    await mkdir(configDir, { recursive: true });
    return this.add({ id, name: name.trim() || 'account', configDir, isDefault: false });
  }

  addFolder(configDir: string, name: string): Account {
    const existing = this.list().find((account) => samePath(account.configDir, configDir));
    if (existing) return existing;
    const isDefault = samePath(configDir, join(this.home, '.claude'));
    return this.add({ id: randomUUID(), name, configDir: resolve(configDir), isDefault });
  }

  rename(id: string, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.store.set({ accounts: this.list().map((account) => (account.id === id ? { ...account, name: trimmed } : account)) });
  }

  /** Forgets the account. Its folder and everything in it stay on disk. */
  remove(id: string): void {
    this.store.set({ accounts: this.list().filter((account) => account.id !== id) });
  }

  private add(account: Account): Account {
    this.store.set({ accounts: [...this.list(), account] });
    return account;
  }
}
