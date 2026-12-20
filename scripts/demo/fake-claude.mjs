// Stands in for Claude Code in the demo and in the end-to-end tests. It makes no network calls apart from
// the hook and statusline addresses that Lora Harness passes to it.
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { scenes } from './scenes.mjs';

const args = process.argv.slice(2);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
const log = (entry) => appendFileSync(join(homedir(), 'fake-claude.jsonl'), `${JSON.stringify({ configDir, ...entry })}\n`);

if (args[0] === '-p') {
  console.log(JSON.stringify({ type: 'result', is_error: false, result: 'Usage is not available in the demo.' }));
  process.exit(0);
}

const sessionId = value('--resume') ?? value('--session-id') ?? randomUUID();
const settings = value('--settings') ? JSON.parse(readFileSync(value('--settings'), 'utf8')) : null;
log({ args, cwd: process.cwd(), codeMode: process.env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE });

const registry = join(configDir, 'sessions', `${process.pid}.json`);
mkdirSync(join(configDir, 'sessions'), { recursive: true });
const setStatus = (status) =>
  writeFileSync(registry, JSON.stringify({ pid: process.pid, sessionId, cwd: process.cwd(), status, statusUpdatedAt: Date.now() }));
process.on('exit', () => rmSync(registry, { force: true }));

const post = (url, body) => fetch(url, { method: 'POST', body: JSON.stringify({ session_id: sessionId, ...body }) }).catch(() => undefined);
const hook = (name, extra = {}) => settings && post(settings.hooks[name][0].hooks[0].url, { hook_event_name: name, ...extra });
const statusline = (body) => {
  const url = settings && /"(http[^"]+)"/.exec(settings.statusLine.command)?.[1];
  return url && post(url, body);
};
const limits = (used) => {
  const inTwoHours = Math.floor(Date.now() / 1000) + 7200;
  return {
    five_hour: { used_percentage: used, resets_at: inTwoHours },
    seven_day: { used_percentage: 31, resets_at: inTwoHours + 86_400 },
  };
};
const contextWindow = (percent) => ({
  context_window_size: 200_000,
  used_percentage: percent,
  current_usage: percent && { input_tokens: 1_000, cache_read_input_tokens: percent * 2_000 - 1_000 },
});

setStatus('idle');
const scene = scenes[sessionId];
process.stdout.write(scene?.text ?? `\r\n  demo session ${sessionId.slice(0, 8)}\r\n\r\n> `);
if (scene) await statusline({ context_window: contextWindow(scene.context) });
if (scene?.status === 'running') {
  setStatus('busy');
  await hook('UserPromptSubmit', { prompt: 'demo' });
}
if (scene?.status === 'waiting') {
  setStatus('waiting');
  await hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm install csv-stringify', description: 'Install the CSV writer' } });
}

let line = '';
process.stdin.setRawMode?.(true);
process.stdin.setEncoding('utf8');
process.stdin.on('data', async (data) => {
  if (data.includes('\x03')) process.exit(0);
  line += data;
  process.stdout.write(data.replace(/\r/g, '\r\n'));
  if (!line.endsWith('\r')) return;
  const command = line.trim();
  line = '';
  log({ input: command });
  if (command === 'exit') process.exit(0);
  setStatus('busy');
  await hook('UserPromptSubmit', { prompt: command });
  if (command === 'approve') {
    setStatus('waiting');
    await hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm run deploy' } });
    return;
  }
  await wait(command === 'slow' ? 2500 : 300);
  await statusline({ rate_limits: limits(64), context_window: contextWindow(command === '/compact' ? null : 42) });
  setStatus('idle');
  await hook('Stop');
  process.stdout.write('done\r\n> ');
});
