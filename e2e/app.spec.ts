import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, type Locator, type Page, _electron, expect, test } from '@playwright/test';
// @ts-expect-error plain JavaScript shared with the screenshot script
import { createDemo } from '../scripts/demo/create.mjs';

let root: string;
let demo: { home: string; userData: string; env: Record<string, string>; log: string };
let app: ElectronApplication;
let page: Page;

async function launch(): Promise<void> {
  app = await _electron.launch({ args: ['.', `--user-data-dir=${demo.userData}`], env: demo.env });
  // Keep test files out of the Recycle Bin, and never block on the native question when closing.
  await app.evaluate(({ shell, dialog }) => {
    shell.trashItem = async (path) => process.getBuiltinModule('node:fs').rmSync(path, { recursive: true });
    dialog.showMessageBoxSync = () => 0;
  });
  page = await app.firstWindow();
  await expect(page.locator('.account-name').first()).toBeVisible();
}

test.beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'lora-e2e-'));
  // The tests read the accounts and the Code Mode switch in the sidebar, where they are hidden at first.
  demo = createDemo(root, { settings: { sidebarParts: ['accounts', 'codeMode', 'pinned', 'folders'].map((id) => ({ id, visible: true })) } });
  await launch();
});

test.afterEach(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const account = (name: string): Locator => page.locator('.account', { has: page.locator('.account-name', { hasText: name }) });
const session = (title: string): Locator => page.locator('.session', { hasText: title });
const calls = (): { args?: string[]; input?: string; cwd?: string; codeMode?: string; configDir: string }[] =>
  existsSync(demo.log) ? readFileSync(demo.log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];

async function open(title: string): Promise<void> {
  const before = calls().length;
  await session(title).locator('.session-open').click();
  await expect.poll(() => calls().length).toBeGreaterThan(before);
}

const pane = (title: string): Locator => page.locator('.pane:visible', { has: page.locator('.pane-head', { hasText: title }) });
const tab = (title: string): Locator => page.locator('.tab', { hasText: title });
const panes = (): Locator => page.locator('.pane:visible');
const inArea = (x: number, y: number) => async () => {
  const box = (await page.locator('#panes').boundingBox())!;
  return { x: box.x + box.width * x, y: box.y + box.height * y };
};

async function drag(from: Locator, to: () => Promise<{ x: number; y: number }>): Promise<void> {
  const box = (await from.boundingBox())!;
  await page.mouse.move(box.x + Math.min(40, box.width / 2), box.y + box.height / 2);
  await page.mouse.down();
  const { x, y } = await to();
  await page.mouse.move(x, y, { steps: 6 });
  await page.mouse.up();
}

/** Where every visible pane is, as rounded fractions of the area. */
async function arrangement(): Promise<Record<string, number[]>> {
  return page.evaluate(() => {
    const area = document.getElementById('panes')!.getBoundingClientRect();
    const entries = [...document.querySelectorAll<HTMLElement>('.pane:not([hidden])')].map((element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      const parts = [(left - area.left) / area.width, (top - area.top) / area.height, width / area.width, height / area.height];
      return [element.querySelector('.pane-head .title')?.textContent ?? '', parts.map((part) => Math.round(part * 20) / 20)] as const;
    });
    return Object.fromEntries(entries);
  });
}

async function openFour(): Promise<void> {
  for (const title of FOUR) await open(title);
  await page.keyboard.press('Control+Shift+Backslash');
  await expect(page.locator('.pane:visible .terminal-host')).toHaveCount(4);
}
const FOUR = ['Contact form validation', 'Dark mode for recipe pages', 'Upgrade the payment client', 'Faster image loading'];

test('lists accounts, limits and sessions', async () => {
  await expect(page.locator('.account-name')).toHaveText([/default/, /work/, /client/]);
  await expect(account('default').locator('.limit-value')).toHaveText(['100%', '46%']);
  await expect(account('client').locator('.limit-value')).toHaveText(['unknown', 'unknown']);
  await expect(session('Coupon bug in cart total')).toContainText('fix/cart-total');
  await expect(account('work').locator('.account-name')).toHaveText('work - work@demo.example');
  await expect(page.locator('.folder-name')).toHaveText(['shop-api', 'reports', 'recipe-site', 'landing-page', 'dotfiles']);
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

test('shows how full the context window of each terminal is', async () => {
  await open('Contact form validation');
  const inTab = tab('Contact form validation').locator('.context');
  await expect(inTab).toBeHidden();
  await page.keyboard.type('go\r');
  await expect(inTab.locator('.context-value')).toHaveText('42%');
  await expect(inTab).toHaveAttribute('title', /84k tokens[^]*200k tokens/);

  await session('CSV export for monthly report').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open side by side' }).click();
  const inPane = pane('CSV export for monthly report').locator('.context');
  await expect(inPane).toHaveClass(/high/);
  await expect(inPane.locator('.context-value')).toHaveText('81%');
  await expect(inPane.locator('.context-tokens')).toHaveText('162k');
  await expect(pane('Contact form validation').locator('.context-value')).toHaveText('42%');

  await pane('Contact form validation').locator('.terminal-host').click();
  await page.keyboard.type('/compact\r');
  await expect(pane('Contact form validation').locator('.context')).toHaveClass(/unknown/);
  await page.keyboard.type('exit\r');
  await expect(pane('Contact form validation').locator('.context')).toHaveCount(0);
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
  await expect(account('second').locator('.account-name')).toHaveText('second');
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
  await expect(page.locator('.folder-name').first()).toHaveText('Pinned');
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
  expect(await arrangement()).toEqual({ 'Contact form validation': [0, 0, 0.5, 1], 'Dark mode for recipe pages': [0.5, 0, 0.5, 1] });

  await page.keyboard.press('Control+k');
  await page.keyboard.type('payment');
  await page.keyboard.press('Enter');
  await expect(page.locator('.pane:visible .terminal-host')).toHaveCount(3);
  await page.keyboard.press('Control+Backslash');
  await expect(page.locator('.pane:visible .terminal-host')).toHaveCount(1);
  await page.keyboard.press('Control+Backslash');
  await expect(page.locator('.pane:visible .terminal-host')).toHaveCount(3);
});

test('speaks Turkish', async () => {
  await page.keyboard.press('Control+,');
  await page.locator('dialog select').selectOption('tr');
  await expect(page.locator('dialog h2')).toHaveText('Ayarlar');
  await page.keyboard.press('Escape');
  await expect(page.locator('.new-session')).toContainText('Yeni oturum');
  await expect(account('client').locator('.limit-value').first()).toHaveText('bilinmiyor');
});

test('shares folders between accounts and narrows the list to one account', async () => {
  const folder = page.locator('.folder', { has: page.locator('.folder-name', { hasText: 'shop-api' }) });
  await expect(folder).toHaveCount(1);
  await expect(folder.locator('.session', { hasText: 'Coupon bug' }).locator('.account-tag')).toHaveText('work');
  await expect(folder.locator('.session', { hasText: 'order history' }).locator('.account-tag')).toHaveText('default');

  await account('client').locator('.account-name').click();
  await expect(page.locator('.session')).toHaveCount(1);
  await account('client').locator('.account-name').click();
  await expect(folder).toBeVisible();

  await folder.locator('.folder-row').hover();
  await folder.locator('.folder-row .more').click();
  await expect(page.locator('dialog input[type=text]')).toHaveValue(join(root, 'code', 'shop-api'));
});

test('Code Mode lists only its own sessions and starts new ones in Code Mode', async () => {
  const titles = page.locator('.session .title');
  await expect(session('Convert recipes to metric')).toHaveCount(0);
  await open('Contact form validation');
  expect(calls().at(-1)!.codeMode).toBe('0');

  await page.locator('#code-mode').click();
  await expect(titles).toHaveText(['Rename fields in all endpoints', 'Convert recipes to metric']);
  await page.keyboard.press('Control+k');
  await expect(page.locator('.palette-item')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await open('Convert recipes to metric');
  expect(calls().at(-1)!.codeMode).toBe('1');

  await page.keyboard.press('Control+t');
  await page.locator('.choice', { hasText: 'client' }).click();
  await page.locator('dialog button[type=submit]').click();
  await expect.poll(() => calls().length).toBe(3);
  expect(calls().at(-1)!.args).toContain('--session-id');
  expect(calls().at(-1)!.codeMode).toBe('1');
  await expect(titles).toHaveCount(3);

  await page.keyboard.press('Control+Shift+m');
  await expect(session('Contact form validation')).toBeVisible();
  await expect(session('Convert recipes to metric')).toHaveCount(0);
});

test('shows four terminals at once, moves and resizes them with the mouse', async () => {
  await openFour();
  const [a, b, c, d] = FOUR as [string, string, string, string];
  expect(await arrangement()).toEqual({ [a]: [0, 0, 0.5, 0.5], [b]: [0.5, 0, 0.5, 0.5], [c]: [0, 0.5, 0.5, 0.5], [d]: [0.5, 0.5, 0.5, 0.5] });

  await drag(pane(a).locator('.pane-head'), inArea(0.75, 0.75));
  expect(await arrangement()).toMatchObject({ [a]: [0.5, 0.5, 0.5, 0.5], [d]: [0, 0, 0.5, 0.5] });
  await drag(pane(d).locator('.pane-head'), inArea(0.02, 0.75));
  expect(await arrangement()).toMatchObject({ [d]: [0, 0.5, 0.25, 0.5], [c]: [0.25, 0.5, 0.25, 0.5], [b]: [0, 0, 1, 0.5] });

  const before = await arrangement();
  await page.mouse.move(...Object.values(await inArea(0.02, 0.2)()) as [number, number]);
  await drag(page.locator('.divider.column:visible'), inArea(0.5, 0.7));
  expect((await arrangement())[b]).toEqual([0, 0, 1, 0.7]);
  // Away from the middle, where the line between the lower panes crosses it.
  await page.locator('.divider.column:visible').dblclick({ position: { x: 30, y: 4 } });
  expect(await arrangement()).toEqual(before);

  // Escape cancels, and the terminals still work after all that.
  const head = (await pane(b).locator('.pane-head').boundingBox())!;
  await page.mouse.move(head.x + 40, head.y + 10);
  await page.mouse.down();
  await page.mouse.move(head.x + 60, head.y + 600, { steps: 4 });
  await expect(page.locator('.drop-preview')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await arrangement()).toEqual(before);
  await pane(c).locator('.pane-head').click();
  await page.keyboard.type('hello\r');
  await expect.poll(() => calls().some(({ input }) => input === 'hello')).toBe(true);
});

test('a double click fills the window and the next one brings the arrangement back', async () => {
  await openFour();
  await drag(page.locator('.divider.column:visible'), inArea(0.5, 0.3));
  const before = await arrangement();
  await pane(FOUR[2]!).locator('.pane-head .title').dblclick();
  expect(await arrangement()).toEqual({ [FOUR[2]!]: [0, 0, 1, 1] });
  await pane(FOUR[2]!).locator('.pane-head .title').dblclick();
  expect(await arrangement()).toEqual(before);

  // The same on the tab bar, also for a tab without a pane.
  await tab(FOUR[0]!).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Hide pane, keep tab' }).click();
  await expect(panes()).toHaveCount(3);
  const three = await arrangement();
  await tab(FOUR[0]!).locator('.title').dblclick();
  expect(await arrangement()).toEqual({ [FOUR[0]!]: [0, 0, 1, 1] });
  await tab(FOUR[0]!).locator('.title').dblclick();
  expect(await arrangement()).toEqual(three);
});

test('the title menu opens a session below, and the list can be dragged into the panes', async () => {
  await open('Contact form validation');
  await drag(session('Dark mode for recipe pages').locator('.title'), inArea(0.95, 0.5));
  await expect(page.locator('.pane:visible .terminal-host')).toHaveCount(2);
  expect((await arrangement())['Dark mode for recipe pages']).toEqual([0.5, 0, 0.5, 1]);

  await pane('Contact form validation').locator('.pane-head').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New session below…' }).click();
  await expect(page.locator('dialog input[type=text]')).toHaveValue(join(root, 'code', 'landing-page'));
  await page.locator('dialog button[type=submit]').click();
  await expect.poll(async () => (await arrangement())['New session']).toEqual([0, 0.5, 0.5, 0.5]);

  await pane('Contact form validation').locator('.pane-head').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename…' }).click();
  await page.locator('dialog input').fill('Form rules');
  await page.keyboard.press('Enter');
  await expect(pane('Form rules')).toBeVisible();
});

test('brings the arrangement back after a restart without starting anything', async () => {
  await openFour();
  await drag(page.locator('.divider.column:visible'), inArea(0.5, 0.3));
  const before = await arrangement();
  const started = calls().length;
  await app.close();
  rmSync(join(demo.home, '.claude', 'projects', join(root, 'code', 'recipe-site').replace(/[^a-zA-Z0-9]/g, '-')), { recursive: true });
  await launch();

  // Two of the four sessions are gone from the disk.
  await expect(page.locator('.tab')).toHaveCount(2);
  await expect(page.locator('.paused')).toHaveCount(2);
  expect(calls().filter(({ args }) => args)).toHaveLength(started);
  expect(Object.keys(before)).toEqual(expect.arrayContaining(Object.keys(await arrangement())));
  await pane(FOUR[0]!).getByRole('button', { name: 'Resume' }).click();
  await expect.poll(() => calls().filter(({ args }) => args).length).toBe(started + 1);
  await expect(pane(FOUR[0]!).locator('.terminal-host')).toBeVisible();
  await expect(page.locator('.paused')).toHaveCount(1);
});

test('keeps every pane in place over a restart and resumes all of them', async () => {
  await openFour();
  await drag(page.locator('.divider.column:visible'), inArea(0.5, 0.3));
  const before = await arrangement();
  await app.close();
  await launch();
  await expect(page.locator('.paused')).toHaveCount(4);
  expect(await arrangement()).toEqual(before);
  await page.getByRole('button', { name: 'Resume all (4)' }).click();
  await expect(page.locator('.pane:visible .terminal-host')).toHaveCount(4);
  await expect(page.locator('.paused')).toHaveCount(0);
  expect(await arrangement()).toEqual(before);
});

test('offers an update, shows its progress and asks before it stops a working session', async () => {
  // The app sends its state whenever a session changes, so the made-up update has to be part of every message.
  await app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]!;
    const send = webContents.send.bind(webContents);
    webContents.send = (channel, ...args) => {
      const { update } = globalThis as unknown as { update?: object };
      send(channel, ...(channel === 'state' && update ? [JSON.stringify({ ...JSON.parse(args[0]), update })] : args));
    };
  });
  const show = async (update: object) => {
    const state = await page.evaluate(() => (window as unknown as { lora: { getState(): Promise<object> } }).lora.getState());
    await app.evaluate(({ BrowserWindow }, next) => {
      (globalThis as unknown as { update: object }).update = next.update;
      BrowserWindow.getAllWindows()[0]!.webContents.send('state', JSON.stringify(next.state));
    }, { state, update });
  };
  const base = { version: '9.0.0', percent: 0, error: null };
  await expect(page.locator('#update')).toBeEmpty();
  await open('Faster image loading');
  await page.keyboard.type('slow\r');
  await expect(session('Faster image loading').locator('.state')).toHaveText('running');

  await app.evaluate(({ dialog }) => {
    const seen = globalThis as unknown as { asked: number };
    seen.asked = 0;
    dialog.showMessageBoxSync = () => {
      seen.asked++;
      return 1;
    };
  });
  await show({ ...base, status: 'available' });
  await expect(page.locator('#update')).toContainText('Version 9.0.0 is available');
  await page.getByRole('button', { name: 'Update and restart' }).click();
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { asked: number }).asked)).toBe(1);
  await app.evaluate(({ dialog }) => void (dialog.showMessageBoxSync = () => 0));

  await show({ ...base, status: 'downloading', percent: 42 });
  await expect(page.locator('#update')).toContainText('42%');
  await show({ ...base, status: 'failed', error: 'no connection' });
  await expect(page.locator('#update')).toContainText('no connection');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test("shows what's new once after an update, and any time from the settings", async () => {
  const versions: number = JSON.parse(readFileSync('src/i18n/whats-new.json', 'utf8')).length;
  await expect(page.locator('dialog')).toHaveCount(0);
  await app.close();
  writeFileSync(join(demo.userData, 'news.json'), JSON.stringify({ seenVersion: '0.1.0' }));
  await launch();
  await expect(page.locator('dialog h2')).toHaveText("What’s new");
  await expect(page.locator('dialog h3')).toHaveCount(versions - 1);
  await page.keyboard.press('Escape');
  await app.close();
  await launch();
  await expect(page.locator('dialog')).toHaveCount(0);

  await page.keyboard.press('Control+,');
  await page.getByRole('button', { name: 'Check now' }).click();
  await expect(page.locator('dialog')).toContainText('Updates work only in the installed app.');
  await page.getByRole('button', { name: "What’s new" }).click();
  await expect(page.locator('dialog h3')).toHaveCount(versions);
});