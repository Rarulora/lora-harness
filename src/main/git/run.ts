import { execFile } from 'node:child_process';

export interface GitOutput {
  code: number | 'missing' | 'too-long' | 'failed';
  stdout: string;
  stderr: string;
}

const MAX_OUTPUT = 4 * 1024 * 1024;

/**
 * Runs git in a folder. The folder can be any repository, so git must not start the programs its config names:
 * no file system monitor, and callers of diff pass --no-ext-diff and --no-textconv. It also takes no locks,
 * because Claude Code works in the same repository.
 */
export function runGit(folder: string, args: string[], timeout = 15_000): Promise<GitOutput> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', '-C', folder, ...args],
      { timeout, maxBuffer: MAX_OUTPUT, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' } },
      (error, stdout, stderr) => {
        const code = !error
          ? 0
          : error.code === 'ENOENT'
            ? 'missing'
            : String(error.code) === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
              ? 'too-long'
              : typeof error.code === 'number'
                ? error.code
                : 'failed';
        resolve({ code, stdout, stderr });
      },
    );
  });
}

export async function repositoryRoot(folder: string): Promise<string | 'git-missing' | 'not-repo'> {
  const { code, stdout } = await runGit(folder, ['rev-parse', '--show-toplevel']);
  if (code === 'missing') return 'git-missing';
  return code === 0 && stdout.trim() ? stdout.trim() : 'not-repo';
}
