import { delimiter, join } from 'node:path';
import type { Account } from '../../shared/types';
import { isFile } from '../util/fs';

/** A program and its arguments. A string is a finished Windows command line that must not be quoted again. */
export interface Command {
  file: string;
  args: string[] | string;
}

/** Finds the Claude Code program: the user's own choice, then PATH, then the usual install folders. */
export async function findClaude(custom: string, env: NodeJS.ProcessEnv, home: string): Promise<string | null> {
  if (custom) return (await isFile(custom)) ? custom : null;
  const directories = [
    ...(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean),
    join(home, '.local', 'bin'),
    ...(env.APPDATA ? [join(env.APPDATA, 'npm')] : []),
  ];
  for (const name of ['claude.exe', 'claude.cmd']) {
    for (const directory of directories) {
      const path = join(directory, name);
      if (await isFile(path)) return path;
    }
  }
  return null;
}

// Variables that describe the session or terminal this app was started from, not the one it is about to start.
const INHERITED =
  /^(CLAUDECODE|CLAUDE_CONFIG_DIR|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_(CHILD|MESSAGING|SESSION|STARTER|BRIDGE)_.*|CLAUDE_CODE_(ENTRYPOINT|EXECPATH|SSE_PORT)|CLAUDE_CODE_EXPERIMENTAL_CODE_MODE.*|TERM_PROGRAM.*|WT_.*|VSCODE_.*|ELECTRON_.*|NODE_OPTIONS|NO_COLOR)$/i;

/** The environment for a Claude Code process that uses the given account. `codeMode` is left out for anything but a session. */
export function claudeEnv(
  base: NodeJS.ProcessEnv,
  account: Pick<Account, 'configDir' | 'isDefault'>,
  codeMode?: boolean,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(base)) {
    if (value !== undefined && !INHERITED.test(name)) env[name] = value;
  }
  // With CLAUDE_CONFIG_DIR set, even to the default folder, Claude Code looks for its login elsewhere.
  if (!account.isDefault) env.CLAUDE_CONFIG_DIR = account.configDir;
  // A 0 also wins over a 1 in the account's own settings.
  if (codeMode !== undefined) env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE = codeMode ? '1' : '0';
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  return env;
}

export interface LaunchOptions {
  resume?: string;
  newSessionId?: string;
  settingsPath?: string;
  remoteControl: boolean;
}

export function launchArgs({ resume, newSessionId, settingsPath, remoteControl }: LaunchOptions): string[] {
  const args: string[] = [];
  if (resume) args.push('--resume', resume);
  else if (newSessionId) args.push('--session-id', newSessionId);
  if (settingsPath) args.push('--settings', settingsPath);
  // Last, because it takes an optional name that would swallow a following value.
  if (remoteControl) args.push('--remote-control');
  return args;
}

/** Quotes one argument by the rules the Windows C runtime uses to split a command line. */
export function quoteArg(arg: string): string {
  if (arg && !/[\s"&|<>^()]/.test(arg)) return arg;
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/** npm installs a .cmd file, which only cmd.exe can run. */
export function commandFor(claude: string, args: string[]): Command {
  if (!/\.(cmd|bat)$/i.test(claude)) return { file: claude, args };
  const line = [`"${claude}"`, ...args.map(quoteArg)].join(' ');
  return { file: process.env.ComSpec ?? 'cmd.exe', args: `/d /s /c "${line}"` };
}
