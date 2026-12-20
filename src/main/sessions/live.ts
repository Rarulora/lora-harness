import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Account, SessionStatus } from '../../shared/types';
import { isRecord, readJson } from '../util/fs';

export interface LiveSession {
  pid: number;
  sessionId: string;
  status: SessionStatus;
  statusAt: number;
}

const STATUS: Record<string, SessionStatus> = { busy: 'running', waiting: 'waiting', idle: 'done' };

export function parseLiveSession(json: unknown): LiveSession | null {
  if (!isRecord(json) || typeof json.pid !== 'number' || typeof json.sessionId !== 'string') return null;
  return {
    pid: json.pid,
    sessionId: json.sessionId,
    status: STATUS[String(json.status)] ?? 'done',
    statusAt: typeof json.statusUpdatedAt === 'number' ? json.statusUpdatedAt : 0,
  };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Reads the sessions/<pid>.json files that every running Claude Code process keeps in its config folder. */
export async function readLiveSessions(account: Account): Promise<Map<string, LiveSession>> {
  const directory = join(account.configDir, 'sessions');
  const names = await readdir(directory).catch(() => [] as string[]);
  const live = new Map<string, LiveSession>();
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue;
    const session = parseLiveSession(await readJson(join(directory, name)));
    if (!session || !isAlive(session.pid)) continue;
    const known = live.get(session.sessionId);
    if (!known || known.statusAt < session.statusAt) live.set(session.sessionId, session);
  }
  return live;
}
