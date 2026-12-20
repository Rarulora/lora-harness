// Fails when anything personal is in the repository, its history or the packaged app.
// What counts as personal is worked out on this computer at run time, so this file names nobody.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import { join } from 'node:path';

const git = (...args) => execFileSync('git', args, { encoding: 'buffer', maxBuffer: 1 << 30 });
const lines = (buffer) => buffer.toString('utf8').split('\n').filter(Boolean);

function personalWords() {
  const names = new Set();
  const words = new Set([userInfo().username, hostname(), homedir().split(/[\\/]/).pop()]);
  try {
    words.add(lines(git('config', '--global', 'user.email'))[0]);
  } catch {}
  const configs = [join(homedir(), '.claude.json')];
  for (const name of readdirSync(homedir())) {
    if (!name.startsWith('.claude')) continue;
    configs.push(join(homedir(), name, '.claude.json'));
    // Generic names such as ".claude" or ".claude-work" are fine; only report folders that exist here.
    if (name.length > 8 && !name.includes('.json')) words.add(name);
  }
  for (const path of configs) {
    if (!existsSync(path)) continue;
    const { oauthAccount, projects } = JSON.parse(readFileSync(path, 'utf8'));
    for (const key of ['emailAddress', 'accountUuid', 'organizationUuid']) words.add(oauthAccount?.[key]);
    for (const name of String(oauthAccount?.fullName ?? '').split(/\s+/)) if (name.length > 3) names.add(name.toLowerCase());
    for (const project of Object.keys(projects ?? {})) words.add(project).add(project.replaceAll('/', '\\'));
  }
  words.add(process.cwd()).add(process.cwd().replaceAll('\\', '/'));
  for (const word of [...words]) if (!word || word.length < 5) words.delete(word);
  return { words: [...words].map((word) => word.toLowerCase()), names: [...names] };
}

const { words, names } = personalWords();
// People's names can be part of ordinary words, so they only count when they stand alone.
const namePatterns = names.map((name) => new RegExp(`(?<!\\p{L})${RegExp.escape?.(name) ?? name}(?!\\p{L})`, 'u'));
const patterns = [
  /sk-ant-[\w-]{10,}/,
  /gh[pousr]_[A-Za-z0-9]{20,}/,
  /[A-Z]:\\{1,2}Users\\{1,2}(?!someone)[\w.-]+/i,
  /[\w.+-]+@(?!users\.noreply\.github\.com|anthropic\.com)[\w-]+\.(com|net|org|io|dev)\b/i,
];
const problems = [];

function check(where, content, usePatterns = true) {
  const text = content.toString('latin1');
  const lower = content.toString('utf8').toLowerCase();
  const wide = content.toString('utf16le').toLowerCase();
  for (const word of words) if (lower.includes(word) || wide.includes(word)) problems.push(`${where}: contains a personal value (${word.slice(0, 2)}…)`);
  for (const pattern of namePatterns) if (pattern.test(lower)) problems.push(`${where}: contains a person's name`);
  if (usePatterns) for (const pattern of patterns) if (pattern.test(text)) problems.push(`${where}: matches ${pattern}`);
}

// Files as they are now, tracked or about to be.
const files = lines(git('ls-files', '--cached', '--others', '--exclude-standard'));
for (const path of files) if (existsSync(path)) check(path, readFileSync(path), path !== 'package-lock.json' && path !== 'scripts/check-privacy.mjs');

// Every version of every file in the history, and every commit message and author.
let objects = 0;
try {
  for (const entry of lines(git('rev-list', '--objects', '--all'))) {
    const [id, ...name] = entry.split(' ');
    const path = name.join(' ');
    const type = git('cat-file', '-t', id).toString().trim();
    if (type === 'tree') continue;
    objects++;
    const content = git('cat-file', type, id);
    check(`history ${id.slice(0, 8)} ${path}`, content, type === 'blob' && path !== 'package-lock.json' && path !== 'scripts/check-privacy.mjs');
  }
} catch (error) {
  if (files.length && existsSync('.git/refs/heads') && readdirSync('.git/refs/heads').length) throw error;
}

// What users download.
const archive = 'release/win-unpacked/resources/app.asar';
if (existsSync(archive)) check(archive, readFileSync(archive), false);

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`Clean: ${files.length} files, ${objects} objects in the history, ${words.length + names.length} personal values checked.`);
