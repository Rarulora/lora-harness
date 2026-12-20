import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discoverAccounts } from '../src/main/accounts/discovery';
import { AccountService } from '../src/main/accounts/service';

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'lora-accounts-'));
});
afterEach(() => rm(home, { recursive: true, force: true }));

async function login(folder: string, configFile = join(home, folder, '.claude.json')): Promise<void> {
  await mkdir(join(home, folder), { recursive: true });
  await writeFile(configFile, JSON.stringify({ oauthAccount: { accountUuid: folder } }));
}

describe('discoverAccounts', () => {
  const discover = () => discoverAccounts({ home, documents: join(home, 'Documents'), env: { PATH: join(home, 'bin') } });

  it('finds the default folder, shortcuts and other folders with a login, each once', async () => {
    await login('.claude', join(home, '.claude.json'));
    await login('.claude-work');
    await login('.claude-extra');
    await mkdir(join(home, '.claude-backup'), { recursive: true });
    await mkdir(join(home, 'Documents', 'WindowsPowerShell'), { recursive: true });
    await writeFile(
      join(home, 'Documents', 'WindowsPowerShell', 'Microsoft.PowerShell_profile.ps1'),
      'function office { $env:CLAUDE_CONFIG_DIR = "$HOME\\.claude-work"; claude }',
    );

    const found = await discover();
    expect(found.map(({ name, isDefault }) => [name, isDefault])).toEqual([
      ['default', true],
      ['office', false],
      ['claude-extra', false],
    ]);
  });

  it('finds nothing on a computer without Claude Code', async () => {
    expect(await discover()).toEqual([]);
  });
});

describe('AccountService', () => {
  const service = () => new AccountService(join(home, 'accounts.json'), join(home, 'accounts'), home);

  it('adds, renames and remembers accounts', async () => {
    const accounts = service();
    const created = await accounts.create('  work ');
    expect(created.name).toBe('work');
    accounts.rename(created.id, 'office');
    expect(service().list()).toEqual([{ ...created, name: 'office' }]);
  });

  it('removes an account without touching its folder', async () => {
    const accounts = service();
    const { id, configDir } = await accounts.create('work');
    accounts.remove(id);
    expect(accounts.list()).toEqual([]);
    expect((await stat(configDir)).isDirectory()).toBe(true);
  });

  it('does not add a discovered folder twice', () => {
    const accounts = service();
    const found = [{ name: 'a', configDir: join(home, '.claude-a'), isDefault: false }];
    expect(accounts.addDiscovered(found)).toBe(1);
    expect(accounts.addDiscovered(found)).toBe(0);
    expect(accounts.needsDiscovery).toBe(false);
  });
});
