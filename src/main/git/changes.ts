import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChangedFile, ChangesResult, DiffResult } from '../../shared/types';
import { repositoryRoot, runGit } from './run';

/** A repository without a .gitignore can list everything in node_modules. */
const MAX_FILES = 400;
const MAX_DIFF = 300_000;
/** What a repository without a first commit is compared with. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const kindOf = (state: string): ChangedFile['kind'] =>
  state.includes('A') ? 'added' : state.includes('D') ? 'deleted' : 'changed';

/** Reads `git status --porcelain=v2 -z --branch`. */
export function parseStatus(text: string): { branch: string | null; hasCommit: boolean; files: ChangedFile[] } {
  let branch: string | null = null;
  let hasCommit = true;
  const files: ChangedFile[] = [];
  const add = (path: string, kind: ChangedFile['kind'], from: string | null = null) => files.push({ path, from, kind, added: null, removed: null });
  const records = text.split('\0');
  for (let index = 0; index < records.length; index++) {
    const record = records[index]!;
    const fields = record.split(' ');
    if (record.startsWith('# branch.head ')) branch = record.slice(14) === '(detached)' ? null : record.slice(14);
    else if (record === '# branch.oid (initial)') hasCommit = false;
    else if (fields[0] === '1') add(fields.slice(8).join(' '), kindOf(fields[1]!));
    // The path before the rename is a record of its own.
    else if (fields[0] === '2') add(fields.slice(9).join(' '), 'renamed', records[++index] ?? null);
    else if (fields[0] === 'u') add(fields.slice(10).join(' '), 'conflict');
    else if (fields[0] === '?') add(record.slice(2), 'untracked');
  }
  return { branch, hasCommit, files };
}

/** Reads `git diff --numstat -z`: added and removed lines by path, null for binary files. */
export function parseNumstat(text: string): Map<string, { added: number | null; removed: number | null }> {
  const counts = new Map<string, { added: number | null; removed: number | null }>();
  const records = text.split('\0');
  const count = (value: string) => (value === '-' ? null : Number(value));
  for (let index = 0; index < records.length; index++) {
    const match = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(records[index]!);
    if (!match) continue;
    let path = match[3]!;
    if (!path) {
      path = records[index + 2] ?? '';
      index += 2;
    }
    counts.set(path, { added: count(match[1]!), removed: count(match[2]!) });
  }
  return counts;
}

async function read(folder: string) {
  const root = await repositoryRoot(folder);
  if (root === 'git-missing' || root === 'not-repo') return { error: root } as const;
  const status = await runGit(root, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all']);
  if (status.code !== 0 && status.code !== 'too-long') return { error: 'git-failed' } as const;
  return { root, ...parseStatus(status.stdout) } as const;
}

export async function readChanges(folder: string): Promise<ChangesResult> {
  const found = await read(folder);
  if (found.error !== undefined) return { ok: false, error: found.error };
  const { root, branch, hasCommit, files } = found;
  const numstat = files.length ? await runGit(root, ['diff', '--no-ext-diff', '--no-textconv', '--numstat', '-z', '-M', hasCommit ? 'HEAD' : EMPTY_TREE]) : null;
  const counts = parseNumstat(numstat?.stdout ?? '');
  const listed = files.slice(0, MAX_FILES).map((file) => ({ ...file, ...counts.get(file.path) }));
  return { ok: true, branch, files: listed, total: files.length };
}

/** A file git does not know yet is shown as if every line of it were new. */
async function readNewFile(path: string): Promise<DiffResult> {
  // Not through a link, which could point anywhere.
  if (!(await lstat(path)).isFile()) return { ok: true, text: '', cut: false, binary: true };
  const file = await open(path, 'r');
  try {
    const { bytesRead, buffer } = await file.read(Buffer.alloc(MAX_DIFF + 1), 0, MAX_DIFF + 1, 0);
    const data = buffer.subarray(0, Math.min(bytesRead, MAX_DIFF));
    if (data.includes(0)) return { ok: true, text: '', cut: false, binary: true };
    const lines = data.toString('utf8').replace(/\r?\n$/, '').split(/\r?\n/);
    return { ok: true, text: `@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join('\n')}`, cut: bytesRead > MAX_DIFF, binary: false };
  } finally {
    await file.close();
  }
}

/** The changed lines of one file. Only files that git lists as changed can be read. */
export async function readDiff(folder: string, path: string): Promise<DiffResult> {
  const found = await read(folder);
  if (found.error !== undefined) return { ok: false, error: found.error };
  const file = found.files.find((candidate) => candidate.path === path);
  if (!file) return { ok: true, text: '', cut: false, binary: false };
  if (file.kind === 'untracked') return readNewFile(join(found.root, path)).catch(() => ({ ok: false, error: 'git-failed' }) as const);
  const paths = file.from ? [file.from, path] : [path];
  const { code, stdout } = await runGit(found.root, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '-M', found.hasCommit ? 'HEAD' : EMPTY_TREE, '--', ...paths]);
  if (code !== 0 && code !== 'too-long') return { ok: false, error: 'git-failed' };
  return { ok: true, text: stdout.slice(0, MAX_DIFF), cut: stdout.length > MAX_DIFF, binary: /^Binary files /m.test(stdout) };
}

/** The full path of a changed file, or null when git does not list it. */
export async function changedFilePath(folder: string, path: string): Promise<string | null> {
  const found = await read(folder);
  return found.error === undefined && found.files.some((file) => file.path === path) ? join(found.root, path) : null;
}
