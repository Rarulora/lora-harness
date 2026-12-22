import { basename, dirname, join, relative, resolve } from 'node:path';
import type { WorktreeResult } from '../../shared/types';
import { isDirectory } from '../util/fs';
import { JsonStore } from '../util/json-store';
import { repositoryRoot, runGit } from './run';

const ADD_TIMEOUT = 120_000;

interface Worktree {
  path: string;
  /** The repository it was made from. */
  project: string;
}

const same = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
const inside = (path: string, folder: string) => same(path, folder) || resolve(path).toLowerCase().startsWith(`${resolve(folder).toLowerCase()}\\`);
/** git explains itself on several lines. The one with the reason starts with "fatal:" or "error:". */
const reasonOf = (stderr: string) => {
  const lines = stderr.trim().split(/\r?\n/);
  return (lines.find((line) => /^(fatal|error):/.test(line)) ?? lines.at(-1) ?? '').replace(/^(fatal|error):\s*/, '').slice(0, 300);
};

/** Makes and removes worktrees, and remembers which ones are its own. It never touches the others. */
export class Worktrees {
  private readonly store: JsonStore<{ list: Worktree[] }>;
  /** Asked for every session on every update, so the answers are kept until the list changes. */
  private readonly found = new Map<string, Worktree | undefined>();

  constructor(path: string) {
    this.store = new JsonStore(path, { list: [] });
  }

  /** The worktree a folder is in, when this app made it. */
  find(folder: string): Worktree | undefined {
    const { list } = this.store.get();
    if (!list.length || !folder) return undefined;
    if (!this.found.has(folder)) this.found.set(folder, list.find(({ path }) => inside(folder, path)));
    return this.found.get(folder);
  }

  private save(list: Worktree[]): void {
    this.found.clear();
    this.store.set({ list });
  }

  /** Makes a new branch in a folder of its own next to the repository. */
  async add(folder: string, branch: string): Promise<WorktreeResult> {
    const root = await repositoryRoot(folder);
    if (root === 'git-missing' || root === 'not-repo') return { ok: false, reason: root };
    // From inside a worktree this leads to the repository behind it.
    const common = (await runGit(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).stdout.trim();
    const project = resolve(basename(common) === '.git' ? dirname(common) : root);
    const name = branch.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+|[-.]+$/g, '');
    if (!name || (await runGit(root, ['check-ref-format', '--branch', branch])).code !== 0) return { ok: false, reason: 'branch-name' };
    const path = join(dirname(project), `${basename(project)}-worktrees`, name);
    const { code, stderr } = await runGit(root, ['worktree', 'add', '-b', branch, path], ADD_TIMEOUT);
    if (code !== 0) return { ok: false, reason: reasonOf(stderr) || String(code) };
    this.save([...this.store.get().list.filter((known) => !same(known.path, path)), { path, project }]);
    const below = join(path, relative(resolve(root), resolve(folder)));
    return { ok: true, cwd: (await isDirectory(below)) ? below : path };
  }

  /** Returns null, or why git refused. It refuses while there are changes that are not committed. */
  async remove(worktree: Worktree): Promise<string | null> {
    if (await isDirectory(worktree.path)) {
      const { code, stderr } = await runGit(worktree.project, ['worktree', 'remove', worktree.path], ADD_TIMEOUT);
      if (code !== 0) return reasonOf(stderr) || String(code);
    }
    this.save(this.store.get().list.filter(({ path }) => !same(path, worktree.path)));
    return null;
  }
}
