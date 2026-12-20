import type { SessionStatus } from '../../shared/types';
import type { LiveSession } from './live';

const WAITING_NOTIFICATIONS = new Set(['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input']);

/** What a hook event says about the session, or null when it says nothing. */
export function statusFromHook(event: Record<string, unknown>): SessionStatus | null {
  switch (event.hook_event_name) {
    case 'UserPromptSubmit':
      return 'running';
    case 'PermissionRequest':
      return 'waiting';
    case 'Notification':
      return WAITING_NOTIFICATIONS.has(String(event.notification_type)) ? 'waiting' : null;
    case 'Stop':
    case 'StopFailure':
    case 'SessionEnd':
      return 'done';
    default:
      return null;
  }
}

/**
 * Combines hook events, which are immediate but only exist for sessions this app started, with Claude Code's
 * own list of running sessions, which also sees other terminals and the moment an approval is answered.
 * Whichever spoke last is right.
 */
export class StatusTracker {
  private readonly fromHooks = new Map<string, { status: SessionStatus; at: number }>();

  record(sessionId: string, status: SessionStatus, at: number): void {
    this.fromHooks.set(sessionId, { status, at });
  }

  forget(sessionId: string): void {
    this.fromHooks.delete(sessionId);
  }

  resolve(sessionId: string, live: LiveSession | undefined): SessionStatus {
    const hook = this.fromHooks.get(sessionId);
    if (hook && (!live || hook.at >= live.statusAt)) return hook.status;
    return live?.status ?? 'done';
  }
}
