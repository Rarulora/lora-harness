import { isAbsolute, relative, resolve } from 'node:path';

/** Commands that take something away, send something out or bring something in. */
const HEAVY = [
  'git push', 'git * push', 'git reset --hard', 'git clean', 'git branch -D', 'git * --force',
  'rm', 'rmdir', 'del', 'erase', 'rd', 'Remove-Item', 'ri',
  'npm install', 'npm i', 'npm ci', 'npm add', 'npm uninstall', 'npm publish', 'npm * install', 'pnpm install', 'pnpm add', 'pnpm publish', 'yarn add', 'yarn install', 'yarn publish', 'bun add', 'bun install',
  'pip install', 'pip3 install', 'python -m pip install', 'uv add', 'uv pip install', 'cargo install', 'cargo add', 'cargo publish', 'gem install', 'dotnet add', 'winget install', 'choco install', 'scoop install',
  'gh pr merge', 'gh release', 'gh repo delete', 'gh api',
];
/**
 * Rules for the sessions of a team. Many people let Claude Code run commands without asking. With these it still asks
 * for the heavy ones, because an "ask" rule counts in every mode.
 */
export const ASK_RULES: string[] = ['Bash', 'PowerShell'].flatMap((tool) => HEAVY.flatMap((command) => [`${tool}(${command})`, `${tool}(${command} *)`]));

/** The same commands wherever they stand in a longer one: after another, in quotes for a second shell, or behind a wrapper. */
const START = String.raw`(?:^|[\s;&|("'\`/\\])`;
const END = String.raw`(?=$|[\s;&|)"'\`])`;
const HEAVY_ANYWHERE = [
  String.raw`git(?:\.exe)?\s[^;&|]*?\b(?:push|clean|restore)`,
  String.raw`git(?:\.exe)?\s[^;&|]*?(?:reset\s[^;&|]*--hard|branch\s[^;&|]*-D|checkout\s[^;&|]*--|stash\s+(?:drop|clear)|--force)`,
  String.raw`(?:rm|rmdir|unlink|shred|del|erase|rd|ri|remove-item|clear-content|format(?=\s+[a-z]:)[^;&|]*|mkfs\S*|diskpart|shutdown)(?:\.exe)?`,
  String.raw`find\s[^;&|]*-delete`,
  String.raw`(?:npm|pnpm|yarn|bun)(?:\.cmd)?\s(?:[^;&|]*\s)?(?:install|i|ci|add|uninstall|remove|update|upgrade|publish|link)`,
  String.raw`npx(?:\.cmd)?\s[^;&|]*(?:-y|--yes)`,
  String.raw`(?:pip3?|uv|poetry|cargo|gem|go|composer|apt|apt-get|brew|winget|choco|scoop)(?:\.exe)?\s(?:[^;&|]*\s)?(?:install|add|uninstall|remove|publish|get|sync)`,
  String.raw`dotnet\s+(?:add|nuget)`,
  String.raw`gh\s+(?:pr\s+merge|release|repo\s+delete|api|workflow\s+run)`,
  String.raw`(?:iex|invoke-expression|sudo|runas)`,
].map((command) => new RegExp(START + '(?:' + command + ')' + END, 'i'));
const PIPED_TO_SHELL = /\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\|\s*(?:pwsh|powershell|cmd|node|python3?)\b/i;

/** Whether a command of a team session has to be asked about, whatever Claude Code itself would allow. */
export const isHeavy = (command: string): boolean => PIPED_TO_SHELL.test(command) || HEAVY_ANYWHERE.some((known) => known.test(command));

/**
 * The answer to Claude Code before a team session runs a command. It sees the command as Claude wrote it. The rules
 * above see it only after other hooks have changed it, and then may not know it any more.
 */
export function guard(event: Record<string, unknown>): object {
  const input = event.tool_input as { command?: unknown } | undefined;
  if (typeof input?.command !== 'string' || !isHeavy(input.command)) return {};
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Lora Harness asks before a session of a team deletes, sends or installs something.' } };
}

const READING = new Set(['Read', 'Grep', 'Glob', 'LS']);
const WRITING = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/** One plain command each, without anything that could chain, redirect or fill in another one. */
const ROUTINE = [
  /^(npm|pnpm|yarn|bun)( run)? (test|lint|build|typecheck|check|format)(:[\w-]+)?( .*)?$/,
  /^npx (tsc|vitest|jest|eslint|prettier|playwright test)( .*)?$/,
  /^(tsc|vitest|jest|eslint|prettier|pytest)( .*)?$/,
  /^(python|python3|py) -m pytest( .*)?$/,
  /^node --test( .*)?$/,
  /^cargo (test|build|check|clippy|fmt)( .*)?$/,
  /^go (test|build|vet)( .*)?$/,
  /^dotnet (test|build)( .*)?$/,
  /^git (status|diff|log|show|add|commit)( .*)?$/,
  /^(ls|dir|pwd|cat|head|tail|wc|grep|rg)( .*)?$/,
];
/** Scripts with such a name send something out, and these files hold secrets. */
const SENSITIVE = /deploy|publish|release|upload|(^|[\s"'\\/])\.(env|npmrc|git|ssh|aws|claude)\b|secret|credential|id_rsa/i;
const TRICKY = /[`$<>;|&\r\n]/;
/** Options with which harmless commands run other programs or write somewhere else. */
const REACHING = /(^|\s)(--?(ext-diff|output|exec|pre|config|require|import|loader|rootdir|prefix|upload-pack|no-verify|amend)\b|-[co]\b)/i;

function isRoutineCommand(command: string): boolean {
  const parts = command.trim().replace(/ 2>&1$/, '').split(' && ');
  return parts.every((part) => {
    // A wrapper that some people put before every command to shorten its output.
    const words = part.trim().replace(/^rtk (?!proxy\b)/, '');
    if (TRICKY.test(words) || REACHING.test(words) || SENSITIVE.test(words)) return false;
    // Nothing outside the folder of the session.
    if (words.split(/\s+/).some((word) => /^["']?([/~\\]|[a-z]:)|\.\./i.test(word))) return false;
    return ROUTINE.some((known) => known.test(words));
  });
}

export function isInside(folder: string, path: string): boolean {
  const way = relative(resolve(folder), resolve(folder, path));
  return !way.startsWith('..') && !isAbsolute(way);
}

/**
 * Whether the lead may answer this request of a session. Everything else goes to the user. It only knows what is
 * harmless, never what is harmful, so something new or odd is always asked.
 */
export function isRoutine(tool: string, detail: string, folder: string, complete: boolean): boolean {
  if (!complete || !detail) return false;
  if (tool === 'Bash') return isRoutineCommand(detail);
  if (READING.has(tool) || WRITING.has(tool)) return isInside(folder, detail) && !/(^|[\\/])\.(git|claude|env)/i.test(detail);
  return false;
}
