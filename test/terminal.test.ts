import { describe, expect, it } from 'vitest';
import { buildSessionSettings } from '../src/main/hooks/session-settings';
import { claudeEnv, commandFor, launchArgs, quoteArg } from '../src/main/terminal/claude-cli';

describe('claudeEnv', () => {
  it('points a custom account to its folder and leaves the default one alone', () => {
    const base = { PATH: 'x', CLAUDE_CONFIG_DIR: 'inherited', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_CODE_USE_BEDROCK: '1' };
    expect(claudeEnv(base, { configDir: 'D:/work', isDefault: false })).toMatchObject({ PATH: 'x', CLAUDE_CONFIG_DIR: 'D:/work' });
    const env = claudeEnv(base, { configDir: 'D:/default', isDefault: true });
    expect(env).not.toHaveProperty('CLAUDE_CONFIG_DIR');
    expect(env).not.toHaveProperty('CLAUDECODE');
    expect(env).not.toHaveProperty('CLAUDE_CODE_SESSION_ID');
    expect(env.CLAUDE_CODE_USE_BEDROCK).toBe('1');
  });

  it('always says whether a session uses Code Mode, and never passes on an inherited choice', () => {
    const base = { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1', CLAUDE_CODE_EXPERIMENTAL_CODE_MODE_RESTARTED_FROM: 'x' };
    const account = { configDir: 'D:/work', isDefault: false };
    expect(claudeEnv(base, account, true).CLAUDE_CODE_EXPERIMENTAL_CODE_MODE).toBe('1');
    expect(claudeEnv(base, account, false).CLAUDE_CODE_EXPERIMENTAL_CODE_MODE).toBe('0');
    expect(Object.keys(claudeEnv(base, account)).join()).not.toContain('CODE_MODE');
  });
});

describe('command line', () => {
  it('resumes or starts sessions, with Remote Control last', () => {
    expect(launchArgs({ resume: 'id', settingsPath: 's.json', remoteControl: true })).toEqual([
      '--resume',
      'id',
      '--settings',
      's.json',
      '--remote-control',
    ]);
    expect(launchArgs({ newSessionId: 'id', remoteControl: false })).toEqual(['--session-id', 'id']);
  });

  it('quotes by the Windows rules', () => {
    expect(quoteArg('plain')).toBe('plain');
    expect(quoteArg('two words')).toBe('"two words"');
    expect(quoteArg('say "hi"')).toBe('"say \\"hi\\""');
    expect(quoteArg('C:\\a b\\')).toBe('"C:\\a b\\\\"');
  });

  it('runs an npm shim through cmd.exe and a program directly', () => {
    expect(commandFor('C:/bin/claude.exe', ['a b'])).toEqual({ file: 'C:/bin/claude.exe', args: ['a b'] });
    expect(commandFor('C:/my bin/claude.cmd', ['a b']).args).toBe('/d /s /c ""C:/my bin/claude.cmd" "a b""');
  });
});

describe('buildSessionSettings', () => {
  it('posts every hook to this tab and keeps the spacing of the user status line', () => {
    const settings = buildSessionSettings('http://127.0.0.1:1/secret', 'tab', { command: 'mine', padding: 2 }) as {
      hooks: Record<string, { hooks: { type: string; url: string }[] }[]>;
      statusLine: { command: string; padding: number };
    };
    expect(Object.keys(settings.hooks)).toContain('Stop');
    for (const [entry] of Object.values(settings.hooks)) expect(entry!.hooks[0]).toMatchObject({ type: 'http', url: 'http://127.0.0.1:1/secret/hook/tab' });
    expect(settings.statusLine.command).toContain('/statusline/tab');
    expect(settings.statusLine.padding).toBe(2);
  });
});
