import { isAbsolute, join, normalize } from 'node:path';

/** A shell shortcut such as `claude-work` that starts Claude Code with its own config folder. */
export interface ShellAlias {
  name: string;
  configDir: string;
}

const HOME_REFERENCE = /^(?:~|\$\{?HOME\}?|\$env:USERPROFILE|\$\{env:USERPROFILE\}|\$env:HOME|%USERPROFILE%)(?=[\\/]|$)/i;

function resolveReference(reference: string, home: string): string | null {
  const path = reference
    .trim()
    .replace(HOME_REFERENCE, () => home)
    .replace(/^\/([a-z])\//i, (_, drive: string) => `${drive.toUpperCase()}:/`);
  if (!path || /[$%*?]/.test(path) || /\.jsonl?$/i.test(path)) return null;
  return normalize(isAbsolute(path) ? path : join(home, path)).replace(/[\\/]+$/, '');
}

function findConfigDirs(code: string, home: string): string[] {
  const references: string[] = [];
  for (const match of code.matchAll(/CLAUDE_CONFIG_DIR["']?\s*=\s*(?:"([^"\n]+)"|'([^'\n]+)'|([^\s;&"']+))/g)) {
    references.push(match[1] ?? match[2] ?? match[3] ?? '');
  }
  for (const match of code.matchAll(/"([^"\n]*\.claude[\w.-]*)"|'([^'\n]*\.claude[\w.-]*)'|([^\s"';=()]*\.claude[\w.-]*)/g)) {
    references.push(match[1] ?? match[2] ?? match[3] ?? '');
  }
  const resolved = references.map((reference) => resolveReference(reference, home));
  return [...new Set(resolved.filter((path): path is string => path !== null))];
}

/** The text between the brace at `open` and its partner. */
function bracedBody(text: string, open: number): string {
  let depth = 0;
  for (let index = open; index < text.length; index++) {
    if (text[index] === '{') depth++;
    else if (text[index] === '}' && --depth === 0) return text.slice(open + 1, index);
  }
  return text.slice(open + 1);
}

/** Reads PowerShell functions, shell functions and shell aliases from a profile script. */
export function parseProfile(text: string, home: string): ShellAlias[] {
  const found: ShellAlias[] = [];
  const add = (name: string, code: string) => {
    const [configDir] = findConfigDirs(code, home);
    if (configDir) found.push({ name, configDir });
  };
  for (const match of text.matchAll(/(?:^|\n)[ \t]*(?:function\s+([\w.-]+)\s*(?:\([^)]*\))?|([\w.-]+)\s*\(\s*\))\s*\{/gi)) {
    add((match[1] ?? match[2])!, bracedBody(text, match.index + match[0].length - 1));
  }
  for (const match of text.matchAll(/(?:^|\n)[ \t]*alias\s+([\w.-]+)=(?:"([^\n]*)"|'([^\n]*)'|([^\n]*))/g)) {
    add(match[1]!, match[2] ?? match[3] ?? match[4] ?? '');
  }
  return found;
}

/** Reads a whole script file (.cmd, .bat, .ps1) that is itself the shortcut. */
export function parseScript(name: string, text: string, home: string): ShellAlias[] {
  return findConfigDirs(text.replace(/%~dp0/gi, ''), home).slice(0, 1).map((configDir) => ({ name, configDir }));
}
