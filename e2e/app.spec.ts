import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, type Locator, type Page, _electron, expect, test } from '@playwright/test';
// @ts-expect-error plain JavaScript shared with the screenshot script
import { createDemo } from '../scripts/demo/create.mjs';

let root: string;
let demo: { home: string; userData: string; env: Record<string, string>; log: string };
let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'lora-e2e-'));
  demo = createDemo(root);
  app = await _electron.launch({ args: ['.', `--user-data-dir=${demo.userData}`], env: demo.env });
  // Keep test files out of the Recycle Bin, and never block on the native question when closing.
  await app.evaluate(({ shell, dialog }) => {
    shell.trashItem = async (path) => process.getBuiltinModule('node:fs').rmSync(path, { recursive: true });
    dialog.showMessageBoxSync = () => 0;
  });
  page = await app.firstWindow();
  await expect(page.locator('.account-name').first()).toBeVisible();
});

test.afterEach(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const account = (name: string): Locator => page.locator('.account', { has: page.locator('.account-name', { hasText: name }) });
const session = (title: string): Locator => page.locator('.session', { hasText: title });
const calls = (): { args?: string[]; input?: string; cwd?: string; configDir: string }[] =>
  existsSync(demo.log) ? readFileSync(demo.log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];

async function open(title: string): Promise<void> {
  const before = calls().length;
  await session(title).locator('.session-open').click();
  await expect.poll(() => calls().length).toBeGreaterThan(before);
}

test('lists accounts, limits and sessions', async () => {
  await expect(page.locator('.account-name')).toHaveText([/default/, /work/, /client/]);
  await expect(account('default').locator('.limit-value')).toHaveText(['100%', '46%']);
  await expect(account('client').locator('.limit-value')).toHaveText(['unknown', 'unknown']);
  await expect(session('Coupon bug in cart total')).toContainText('fix/cart-total');
  await expect(account('work').locator('.folder-name')).toHaveText(['shop-api', 'reports']);
});

test('resumes a session with its account, folder and Remote Control', async () => {
  await open('Contact form validation');
  const [call] = calls();
  expect(call!.args).toContain('--resume');
  expect(call!.args!.at(-1)).toBe('--remote-control');
  expect(call!.configDir).toBe(join(demo.home, '.claude-client'));
  expect(call!.cwd).toBe(join(root, 'code', 'landing-page'));
  await expect(page.locator('.tab.active')).toContainText('Contact form validation');
});

test('follows hooks: running, waiting, unread, and live limits', async () => {
  await open('Contact form validation');
  await page.keyboard.type('approve\r');
  await expect(session('Contact form validation').locator('.state')).toHaveText('needs approval');

  await open('Faster image loading');
  await page.keyboard.type('slow\r');
  await expect(session('Faster image loading').locator('.state')).toHaveText('running');
  await page.keyboard.press('Control+Tab');
  await expect(page.locator('.tab.active')).toContainText('Contact form validation');
  await expect(session('Faster image loading').locator('.mark.unread')).toBeVisible();

  await page.keyboard.type('go\r');
  await expect(session('Contact form validation').locator('.state')).toHaveText('done');
  await expect(account('client').locator('.limit-value')).toHaveText(['64%', '31%']);
});

test('searches names and conversations', async () => {
  await page.locator('#search').fill('token bucket');
  await expect(page.locator('.session')).toHaveCount(1);
  await expect(page.locator('.snippet')).toContainText('token bucket');
  await page.locator('#search').fill('csv');
  await expect(session('CSV export for monthly report')).toBeVisible();
});

test('suggests another account when the limit is reached, then starts a session there', async () => {
  await page.keyboard.press('Control+t');
  await page.locator('.choice', { hasText: 'default' }).click();
  await expect(page.locator('.advice')).toContainText('work has room: 71% used');
  await page.locator('.advice button').click();
  await page.locator('dialog input[type=text]').fill(join(root, 'code', 'shop-api'));
  await page.locator('dialog button[type=submit]').click();
  await expect.poll(() => calls().length).toBe(1);
  expect(calls()[0]!.configDir).toBe(join(demo.home, '.claude-work'));
  expect(calls()[0]!.args).toContain('--session-id');
});

test('adds, renames and removes an account', async () => {
  await page.getByRole('button', { name: '+ Add account' }).click();
  await page.locator('dialog input').fill('second');
  await page.locator('dialog button[type=submit]').click();
  await expect(page.locator('.tab.active')).toContainText('Sign in: second');
  await expect.poll(() => calls().length).toBe(1);
  const { configDir, args } = calls()[0]!;
  expect(args).toEqual([]);

  await account('second').locator('.account-head').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename…' }).click();
  await page.locator('dialog input').fill('third');
  await page.keyboard.press('Enter');
  await account('third').locator('.account-head').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove…' }).click();
  await page.getByRole('button', { name: 'Remove from list' }).click();
  await expect(account('third')).toHaveCount(0);
  await expect(page.locator('.tab')).toHaveCount(0);
  expect(existsSync(configDir)).toBe(true);
});

test('renames, pins, archives and deletes a session', async () => {
  const menu = async (title: string, item: string) => {
    await session(title).click({ button: 'right' });
    await page.getByRole('menuitem', { name: item, exact: true }).click();
  };
  await menu('Faster image loading', 'Rename…');
  await page.locator('dialog input').fill('Quick images');
  await page.keyboard.press('Enter');
  await expect(session('Quick images')).toBeVisible();

  await menu('Quick images', 'Pin');
  await expect(account('default').locator('.folder-name').first()).toHaveText('Pinned');
  await menu('Quick images', 'Archive');
  await expect(session('Quick images')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show archived (1)' }).click();
  await menu('Quick images', 'Delete…');
  await page.getByRole('button', { name: 'Delete session' }).click();
  await expect(session('Quick images')).toHaveCount(0);
});

test('splits the view and switches with the palette', async () => {
  await open('Contact form validation');
  await session('Dark mode for recipe pages').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open side by side' }).click();
  await expect(page.locator('.pane:visible .terminal-host')).toHaveCount(2);
  const [left, right] = await Promise.all([0, 1].map((index) => page.locator('.pane').nth(index).boundingBox()));
  expect(right!.x).toBeGreaterThanOrEqual(left!.x + left!.width);
  expect(right!.height).toBe(left!.height);

  await page.keyboard.press('Control+k');
  await page.keyboard.type('payment');
  await page.keyboard.press('Enter');
  await expect(page.locator('.tab')).toHaveCount(3);
  await page.keyboard.press('Control+Backslash');
  await expect(page.locator('.pane:visible .terminal-host')).toHaveCount(1);
});

test('speaks Turkish', async () => {
  await page.keyboard.press('Control+,');
  await page.locator('dialog select').selectOption('tr');
  await expect(page.locator('dialog h2')).toHaveText('Ayarlar');
  await page.keyboard.press('Escape');
  await expect(page.locator('.new-session')).toContainText('Yeni oturum');
  await expect(account('client').locator('.limit-value').first()).toHaveText('bilinmiyor');
});
