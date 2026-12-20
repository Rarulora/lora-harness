import { type MessageKey, type MessageValues, translate } from '../i18n';
import type { AccountView, AppState, SessionView, TabKind } from '../shared/types';
import { type Layout, emptyLayout } from './layout';

/** One tab of the window. The session behind it can change when the user runs /clear. */
export interface UiTab {
  id: string;
  accountId: string;
  kind: TabKind;
  /** Kept after the process ends, so the tab can be resumed. */
  sessionKey: string | null;
  exited: boolean;
  /** The folder a new session was started in. */
  cwd: string | undefined;
}

export const store = {
  app: {
    accounts: [],
    sessions: [],
    settings: { language: 'en', remoteControl: true, notifications: true, fontSize: 14, claudePath: '' },
    claudeFound: true,
    indexing: true,
    version: '',
    windowsBuild: 0,
  } as AppState,
  layout: emptyLayout as Layout,
  tabs: new Map<string, UiTab>(),
};

export const t = (key: MessageKey, values?: MessageValues): string => translate(store.app.settings.language, key, values);

export const findAccount = (id: string): AccountView | undefined => store.app.accounts.find((account) => account.id === id);
export const findSession = (key: string | null): SessionView | undefined =>
  key === null ? undefined : store.app.sessions.find((session) => session.key === key);

export const sessionTitle = (session: SessionView | undefined): string => session?.title || t('session.untitled');

export function tabTitle(tab: UiTab): string {
  if (tab.kind === 'login') return t('tab.signIn', { account: findAccount(tab.accountId)?.name ?? '' });
  return sessionTitle(findSession(tab.sessionKey));
}

type Listener = () => void;
const listeners = new Set<Listener>();
let scheduled = false;

export const onRender = (listener: Listener): void => void listeners.add(listener);

/** Draws everything once, however many changes happened in this frame. */
export function render(): void {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    for (const listener of listeners) listener();
  });
}

/** Small view preferences that only matter to this window. */
export const preferences = {
  get<T>(name: string, fallback: T): T {
    try {
      const saved = localStorage.getItem(name);
      return saved === null ? fallback : (JSON.parse(saved) as T);
    } catch {
      return fallback;
    }
  },
  set(name: string, value: unknown): void {
    localStorage.setItem(name, JSON.stringify(value));
  },
};
