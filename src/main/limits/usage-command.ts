import { execFile } from 'node:child_process';
import type { Account } from '../../shared/types';
import { claudeEnv, commandFor } from '../terminal/claude-cli';
import { isRecord } from '../util/fs';

const ARGS = ['-p', '/usage', '--output-format', 'json', '--no-session-persistence'];

/**
 * Asks Claude Code itself for the account's usage. /usage is a local command: it sends no prompt and uses
 * no tokens. --safe-mode keeps the user's hooks, plugins and MCP servers out of this background call.
 */
export async function runUsageCommand(claude: string, account: Account, cwd: string): Promise<string | null> {
  const run = (args: string[]) =>
    new Promise<string | null>((resolve) => {
      const command = commandFor(claude, args);
      const verbatim = typeof command.args === 'string';
      const child = execFile(
        command.file,
        typeof command.args === 'string' ? [command.args] : command.args,
        {
          cwd,
          env: claudeEnv(process.env, account),
          timeout: 90_000,
          windowsHide: true,
          windowsVerbatimArguments: verbatim,
          maxBuffer: 4 * 1024 * 1024,
        },
        (error, stdout) => resolve(error ? null : readResult(stdout)),
      );
      child.stdin?.end();
    });
  return (await run([...ARGS, '--safe-mode'])) ?? (await run(ARGS));
}

function readResult(stdout: string): string | null {
  const line = stdout.split('\n').findLast((candidate) => candidate.startsWith('{'));
  try {
    const json: unknown = JSON.parse(line ?? '');
    return isRecord(json) && json.is_error !== true && typeof json.result === 'string' ? json.result : null;
  } catch {
    return null;
  }
}
