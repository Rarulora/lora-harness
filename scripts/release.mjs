// Checks and packages the current commit, then uploads it to GitHub as a draft.
// The app only offers published releases, so nobody is asked to update until you publish the draft there.
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const entry = JSON.parse(readFileSync('src/i18n/whats-new.json', 'utf8')).find((notes) => notes.version === version);
const tag = `v${version}`;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const stop = (reason) => {
  console.error(reason);
  process.exit(1);
};

if (!entry) stop(`src/i18n/whats-new.json has no notes for ${version}.`);
if (git('status', '--porcelain')) stop('Commit your changes first.');
git('fetch', '--tags', 'origin');
if (git('tag', '--list', tag)) stop(`${tag} already exists. Raise the version in package.json.`);
const commit = git('rev-parse', 'HEAD');
if (!git('branch', '--remotes', '--contains', commit)) stop('Push this commit first.');

for (const script of ['check', 'e2e', 'dist', 'check:privacy']) execSync(`npm run ${script}`, { stdio: 'inherit' });

const setup = `release/Lora-Harness-Setup-${version}.exe`;
const files = [setup, `${setup}.blockmap`, 'release/latest.yml'];
for (const file of files) if (!existsSync(file)) stop(`${file} is missing.`);
if (!readFileSync('release/latest.yml', 'utf8').includes(`version: ${version}\n`)) stop('release/latest.yml belongs to another version.');

const list = (lines) => lines.map((line) => `- ${line}`).join('\n');
const notes = `${list(entry.en)}\n\n### Türkçe\n\n${list(entry.tr)}\n`;
execFileSync('gh', ['release', 'create', tag, '--draft', '--target', commit, '--title', `Lora Harness ${version}`, '--notes-file', '-', ...files], {
  input: notes,
  stdio: ['pipe', 'inherit', 'inherit'],
});
