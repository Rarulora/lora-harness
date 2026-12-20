import { readdir, realpath } from 'node:fs/promises';
import { basename, delimiter, join, parse } from 'node:path';
import { isDirectory, isFile, readText } from '../util/fs';
import { type ShellAlias, parseProfile, parseScript } from './aliases';
import { ClaudeConfigReader } from './config-file';

export interface DiscoveredAccount {
  name: string;
  configDir: string;
  isDefault: boolean;
}

export interface DiscoveryRoots {
  home: string;
  /** The Documents folder, which Windows may have moved (for example into OneDrive). */
  documents: string;
  env: NodeJS.ProcessEnv;
}

const PROFILE_NAMES = ['profile.ps1', 'Microsoft.PowerShell_profile.ps1'];
const SHELL_RC_NAMES = ['.bashrc', '.bash_profile', '.bash_aliases', '.profile', '.zshrc'];

async function readAliases({ home, documents, env }: DiscoveryRoots): Promise<ShellAlias[]> {
  const aliases: ShellAlias[] = [];
  const profiles = [
    ...[documents, join(home, 'Documents')].flatMap((root) =>
      ['WindowsPowerShell', 'PowerShell'].flatMap((shell) => PROFILE_NAMES.map((name) => join(root, shell, name))),
    ),
    ...SHELL_RC_NAMES.map((name) => join(home, name)),
  ];
  for (const path of new Set(profiles)) {
    const text = await readText(path);
    if (text) aliases.push(...parseProfile(text, home));
  }

  const pathValue = env.PATH ?? env.Path ?? '';
  for (const directory of new Set(pathValue.split(delimiter).filter(Boolean))) {
    const names = await readdir(directory).catch(() => [] as string[]);
    for (const name of names) {
      if (!/^claude.*\.(cmd|bat|ps1)$/i.test(name)) continue;
      const text = await readText(join(directory, name));
      if (text) aliases.push(...parseScript(parse(name).name, text, home));
    }
  }
  return aliases;
}

/** "claude-work" for ".claude-work". */
const nameFromFolder = (configDir: string) => basename(configDir).replace(/^\.+/, '') || configDir;

/**
 * Finds config folders that already have a Claude Code login: the default folder, folders that shell
 * shortcuts point to, the one in CLAUDE_CONFIG_DIR, and other .claude* folders in the home folder.
 */
export async function discoverAccounts(roots: DiscoveryRoots): Promise<DiscoveredAccount[]> {
  const { home, env } = roots;
  const reader = new ClaudeConfigReader();
  const defaultDir = join(home, '.claude');

  const candidates: DiscoveredAccount[] = [{ name: 'default', configDir: defaultDir, isDefault: true }];
  for (const alias of await readAliases(roots)) candidates.push({ ...alias, isDefault: false });
  if (env.CLAUDE_CONFIG_DIR) {
    candidates.push({ name: nameFromFolder(env.CLAUDE_CONFIG_DIR), configDir: env.CLAUDE_CONFIG_DIR, isDefault: false });
  }
  for (const name of await readdir(home).catch(() => [] as string[])) {
    if (/^\.claude./.test(name)) {
      const configDir = join(home, name);
      candidates.push({ name: nameFromFolder(configDir), configDir, isDefault: false });
    }
  }

  const seen = new Set<string>();
  const found: DiscoveredAccount[] = [];
  for (const candidate of candidates) {
    if (!(await isDirectory(candidate.configDir))) continue;
    const real = (await realpath(candidate.configDir).catch(() => candidate.configDir)).toLowerCase();
    if (seen.has(real)) continue;
    const hasCredentials = candidate.isDefault && (await isFile(join(candidate.configDir, '.credentials.json')));
    if (!hasCredentials && !(await reader.read(candidate)).signedIn) continue;
    seen.add(real);
    found.push(candidate);
  }
  return found;
}
