import { JsonStore } from '../util/json-store';
import type { TranscriptSummary } from './transcript';

/** What the user did to a session in this app. */
interface SessionMeta {
  title?: string;
  /** The title Claude Code had when the user renamed the session here. */
  titleBefore?: string | null;
  pinned?: boolean;
  archived?: boolean;
}

export class SessionMetaStore {
  private readonly store: JsonStore<{ sessions: Record<string, SessionMeta> }>;

  constructor(path: string) {
    this.store = new JsonStore(path, { sessions: {} });
  }

  get(key: string): SessionMeta {
    return this.store.get().sessions[key] ?? {};
  }

  patch(key: string, patch: SessionMeta): void {
    this.store.set({ sessions: { ...this.store.get().sessions, [key]: { ...this.get(key), ...patch } } });
  }

  remove(key: string): void {
    const { [key]: _removed, ...sessions } = this.store.get().sessions;
    this.store.set({ sessions });
  }

  /** The newest name wins: one given here, unless the user renamed the session inside Claude Code afterwards. */
  titleOf(key: string, summary: TranscriptSummary | null): string {
    const { title, titleBefore } = this.get(key);
    const custom = summary?.customTitle ?? null;
    if (title && (custom === null || custom === title || custom === titleBefore)) return title;
    return custom ?? summary?.autoTitle ?? summary?.firstPrompt ?? '';
  }
}
