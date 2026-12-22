export interface UserStatusLine {
  command: string;
  padding?: number;
  refreshInterval?: number;
}

/** Events that say what a session is doing. Each one is posted to this app and changes nothing in Claude Code. */
const HOOK_EVENTS = ['UserPromptSubmit', 'PermissionRequest', 'Notification', 'Stop', 'StopFailure', 'SessionEnd'] as const;

/**
 * Settings passed to one session with --settings. Claude Code merges the hooks with the user's own,
 * so nothing in the user's settings files is touched. With `ask` the session belongs to a team, and the heavy commands
 * are always asked about.
 */
export function buildSessionSettings(baseUrl: string, tabId: string, userStatusLine: UserStatusLine | null, ask: string[] = []): object {
  const before = ask.length ? { PreToolUse: [{ matcher: 'Bash|PowerShell|Monitor', hooks: [{ type: 'http', url: `${baseUrl}/guard/${tabId}`, timeout: 5 }] }] } : {};
  const hook = { type: 'http', url: `${baseUrl}/hook/${tabId}`, timeout: 5 };
  return {
    hooks: { ...Object.fromEntries(HOOK_EVENTS.map((event) => [event, [{ hooks: [hook] }]])), ...before },
    ...(ask.length > 0 && { permissions: { ask } }),
    // curl.exe is part of Windows. This exact line works in both Git Bash and PowerShell, whichever Claude Code uses.
    statusLine: {
      type: 'command',
      command: `curl.exe -s -m 8 -H "Content-Type: application/json" --data-binary "@-" "${baseUrl}/statusline/${tabId}"`,
      ...(userStatusLine?.padding !== undefined && { padding: userStatusLine.padding }),
      ...(userStatusLine?.refreshInterval !== undefined && { refreshInterval: userStatusLine.refreshInterval }),
    },
  };
}
