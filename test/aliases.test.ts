import { join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseProfile, parseScript } from '../src/main/accounts/aliases';

const home = normalize('C:/Users/someone');

describe('parseProfile', () => {
  it('follows PowerShell functions that pass a folder name to a helper', () => {
    const profile = `
function Start-Claude {
    param([string]$Folder)
    $env:CLAUDE_CONFIG_DIR = "$HOME\\$Folder"
    if ($true) { claude }
}

function work {
    Start-Claude ".claude-work"
}
function home1 { Start-Claude '.claude-home' }
`;
    expect(parseProfile(profile, home)).toEqual([
      { name: 'work', configDir: join(home, '.claude-work') },
      { name: 'home1', configDir: join(home, '.claude-home') },
    ]);
  });

  it('reads folders set directly, with or without .claude in their name', () => {
    const profile = 'function a { $env:CLAUDE_CONFIG_DIR = "$env:USERPROFILE\\.claude-a"; claude }\nfunction b { $env:CLAUDE_CONFIG_DIR="D:\\configs\\b"; claude }';
    expect(parseProfile(profile, home)).toEqual([
      { name: 'a', configDir: join(home, '.claude-a') },
      { name: 'b', configDir: normalize('D:/configs/b') },
    ]);
  });

  it('reads shell aliases and functions', () => {
    const profile = "alias cw='CLAUDE_CONFIG_DIR=~/.claude-work claude'\nch() { CLAUDE_CONFIG_DIR=$HOME/.claude-home claude \"$@\"; }";
    const found = parseProfile(profile, home);
    expect(found).toContainEqual({ name: 'cw', configDir: join(home, '.claude-work') });
    expect(found).toContainEqual({ name: 'ch', configDir: join(home, '.claude-home') });
  });

  it('ignores functions that have nothing to do with Claude Code', () => {
    expect(parseProfile('function hello { Write-Host "hi" }', home)).toEqual([]);
  });
});

describe('parseScript', () => {
  it('reads a .cmd shortcut', () => {
    const script = '@echo off\r\nset "CLAUDE_CONFIG_DIR=%USERPROFILE%\\.claude-work"\r\nclaude %*\r\n';
    expect(parseScript('claude-work', script, home)).toEqual([{ name: 'claude-work', configDir: join(home, '.claude-work') }]);
  });
});
