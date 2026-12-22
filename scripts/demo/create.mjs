// Builds a made-up home folder with accounts and sessions, for the README screenshot and the end-to-end tests.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoIds } from './scenes.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const HOUR = 3_600_000;
const write = (path, content) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};

/** Returns the paths and the environment to start the app with. */
export function createDemo(root, { language = 'en', settings = {} } = {}) {
  const home = join(root, 'home');
  const userData = join(root, 'user-data');
  const now = Date.now();
  let count = 10;

  const account = (folder, identity, usage) => {
    const configFile = folder === '.claude' ? join(home, '.claude.json') : join(home, folder, '.claude.json');
    mkdirSync(join(home, folder), { recursive: true });
    const read = ([utilization, resetsIn]) => ({ utilization, resets_at: new Date(now + resetsIn * HOUR).toISOString() });
    const cachedUsageUtilization = usage && {
      fetchedAtMs: now,
      accountUuid: identity,
      utilization: { five_hour: read(usage.fiveHour), seven_day: read(usage.weekly) },
    };
    write(configFile, JSON.stringify({ oauthAccount: { accountUuid: identity, emailAddress: `${identity.slice(5)}@demo.example` }, ...(usage && { cachedUsageUtilization }) }));
  };

  const session = (folder, project, title, hoursAgo, branch, words, { id, codeMode = false } = {}) => {
    const cwd = join(root, 'code', project);
    mkdirSync(cwd, { recursive: true });
    const sessionId = id ?? `20000000-0000-4000-8000-0000000000${count++}`;
    const common = { cwd, sessionId, gitBranch: branch, timestamp: new Date(now - hoursAgo * HOUR).toISOString() };
    const lines = [
      ...(codeMode ? [{ type: 'repl-mode', replMode: true, sessionId }] : []),
      { type: 'user', message: { role: 'user', content: words }, ...common },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `Working on it: ${title}` }] }, ...common },
      { type: 'ai-title', aiTitle: title, sessionId },
    ];
    write(
      join(home, folder, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`),
      lines.map((line) => `${JSON.stringify(line)}\n`).join(''),
    );
  };

  account('.claude', 'demo-personal', { fiveHour: [100, 1.4], weekly: [46, 60] });
  account('.claude-work', 'demo-work', { fiveHour: [38, 2.2], weekly: [71, 90] });
  account('.claude-client', 'demo-client', null);
  write(
    join(home, '.bashrc'),
    "alias work='CLAUDE_CONFIG_DIR=~/.claude-work claude'\nalias client='CLAUDE_CONFIG_DIR=~/.claude-client claude'\n",
  );

  session('.claude', 'recipe-site', 'Dark mode for recipe pages', 3, 'dark-mode', 'Add a dark theme');
  session('.claude', 'recipe-site', 'Faster image loading', 26, 'main', 'Images load slowly on phones');
  session('.claude', 'dotfiles', 'Clean up the shell profile', 75, 'main', 'Remove what I no longer use');
  session('.claude-work', 'shop-api', 'Coupon bug in cart total', 0, 'fix/cart-total', 'The cart total is wrong', { id: demoIds.cart });
  session('.claude-work', 'shop-api', 'Rate limits for public endpoints', 5, 'feat/rate-limit', 'Protect the endpoints with a token bucket');
  session('.claude-work', 'shop-api', 'Upgrade the payment client', 28, 'main', 'Move to the new client');
  session('.claude-work', 'reports', 'CSV export for monthly report', 0.1, 'csv-export', 'Add a CSV export', { id: demoIds.export });
  session('.claude-work', 'reports', 'Wrong month in the report header', 50, 'main', 'The header shows the previous month');
  session('.claude', 'shop-api', 'Review the order history page', 7, 'feat/orders', 'Look at the new page');
  session('.claude', 'recipe-site', 'Convert recipes to metric', 4, 'metric', 'Convert every recipe', { codeMode: true });
  session('.claude-work', 'shop-api', 'Rename fields in all endpoints', 2, 'rename', 'Rename the fields everywhere', { codeMode: true });
  session('.claude-client', 'landing-page', 'Contact form validation', 9, 'forms', 'Validate the form before sending');

  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  for (const name of ['fake-claude.mjs', 'scenes.mjs']) copyFileSync(join(here, name), join(bin, name));
  write(join(bin, 'claude.cmd'), '@node "%~dp0fake-claude.mjs" %*\r\n');
  write(join(userData, 'settings.json'), JSON.stringify({ language, claudePath: join(bin, 'claude.cmd'), notifications: false, welcomed: true, ...settings }));

  const env = { ...process.env, USERPROFILE: home, HOME: home };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.ELECTRON_RUN_AS_NODE;
  return { home, userData, env, log: join(home, 'fake-claude.jsonl') };
}
