import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Account } from '../../shared/types';
import { isFile, isRecord, readJson } from '../util/fs';
import type { UserStatusLine } from './session-settings';

const TIMEOUT_MS = 6_000;

/** The status line the user configured, which this app's own entry would otherwise hide. */
export async function readUserStatusLine(account: Account, cwd: string): Promise<UserStatusLine | null> {
  const files = [
    join(cwd, '.claude', 'settings.local.json'),
    join(cwd, '.claude', 'settings.json'),
    join(account.configDir, 'settings.json'),
  ];
  for (const path of files) {
    const settings = await readJson(path);
    if (!isRecord(settings) || !isRecord(settings.statusLine)) continue;
    const { command, padding, refreshInterval } = settings.statusLine;
    if (typeof command !== 'string' || !command) continue;
    return {
      command,
      ...(typeof padding === 'number' && { padding }),
      ...(typeof refreshInterval === 'number' && { refreshInterval }),
    };
  }
  return null;
}

/** Claude Code runs status lines in Git Bash when it is installed and in PowerShell otherwise. */
async function findGitBash(env: NodeJS.ProcessEnv): Promise<string | null> {
  const candidates = [
    env.CLAUDE_CODE_GIT_BASH_PATH,
    ...[env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')].map(
      (root) => root && join(root, 'Git', 'bin', 'bash.exe'),
    ),
  ];
  for (const path of candidates) if (path && (await isFile(path))) return path;
  return null;
}

/** Runs the user's status line the way Claude Code would and returns what it printed. */
export async function runUserStatusLine(command: string, input: string, cwd: string, env: Record<string, string>): Promise<string> {
  const bash = await findGitBash(process.env);
  const [file, args] = bash
    ? [bash, ['-c', command]]
    : ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]];
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, env, windowsHide: true, timeout: TIMEOUT_MS, stdio: ['pipe', 'pipe', 'ignore'] });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
    child.on('error', () => resolve(''));
    child.on('close', (code) => resolve(code === 0 ? output : ''));
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}
