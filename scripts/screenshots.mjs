// Draws build/icon.png and docs/screenshot.png. The screenshot shows the made-up demo data only.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from '@playwright/test';
import { createDemo } from './demo/create.mjs';

const root = mkdtempSync(join(tmpdir(), 'lora-demo-'));
const demo = createDemo(root);
const app = await _electron.launch({ args: ['.', `--user-data-dir=${demo.userData}`], env: demo.env });
try {
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 0;
  });
  const page = await app.firstWindow();
  await page.locator('.session', { hasText: 'Coupon bug' }).locator('.session-open').click();
  await page.locator('.session', { hasText: 'Coupon bug' }).locator('.state.running').waitFor();
  await page.locator('.session', { hasText: 'CSV export' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open side by side' }).click();
  await page.locator('.session', { hasText: 'CSV export' }).locator('.state.waiting').waitFor();
  await page.waitForTimeout(1200);
  mkdirSync('docs', { recursive: true });
  await page.screenshot({ path: 'docs/screenshot.png' });

  const svg = readFileSync('build/icon.svg', 'utf8');
  await page.evaluate((markup) => {
    document.body.style.cssText = 'display:block;background:transparent';
    document.documentElement.style.background = 'transparent';
    document.body.innerHTML = `<div id="icon" style="width:512px;height:512px">${markup}</div>`;
  }, svg);
  await page.setViewportSize({ width: 800, height: 600 });
  await page.locator('#icon').screenshot({ path: 'build/icon.png', omitBackground: true, scale: 'css' });
} finally {
  await app.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
