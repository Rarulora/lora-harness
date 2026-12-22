import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';

/** Ending normally takes up to a few seconds on a busy computer. */
const PATIENCE_MS = 8_000;
const LOOK_EVERY_MS = 100;

/** Leaves as soon as the app is gone, and ends it when it is still there after `patience`. */
const WATCH = `
const [pid, patience, every] = process.argv.slice(1).map(Number);
const until = Date.now() + patience;
setInterval(() => {
  try { process.kill(pid, 0); } catch { process.exit(); }
  if (Date.now() < until) return;
  try { process.kill(pid); } catch {}
  process.exit();
}, every);`;

/**
 * Once in a while the app does not end after everything of its own is saved and closed: Electron waits forever while
 * it takes itself apart. Such a leftover would also keep the app from starting again. Its main thread is stuck, so only
 * another process can end it.
 */
export function guardExit(patience = PATIENCE_MS): void {
  try {
    const guard = spawn(process.execPath, ['-e', WATCH, String(process.pid), String(patience), String(LOOK_EVERY_MS)], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      // The folder of the app has to be free for an update.
      cwd: tmpdir(),
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    guard.on('error', () => undefined);
    guard.unref();
  } catch {
    // Without it the app ends the way it always did.
  }
}
