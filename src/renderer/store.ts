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
  /** It comes from the last run of the app and has not been started again. */
  restored: boolean;
  /** The folder a new session was started in. */
  cwd: string | undefined;
}

export const store = {
  app: {
    accounts: [],
    sessions: [],
    settings: { language: 'en', remoteControl: true, codeMode: false, notifications: true, fontSize: 14, updateChecks: true, claudePath: '', theme: 'night' },
    claudeFound: true,
    indexing: true,
    version: '',
    windowsBuild: 0,
    update: { status: 'idle', version: null, percent: 0, error: null },
    updatedFrom: null,
  } as AppState,
  layout: emptyLayout as Layout,
  tabs: new Map<string, UiTab>(),
};

export const t = (key: MessageKey, values?: MessageValues): string => translate(store.app.settings.language, key, values);

export const findAccount = (id: string): AccountView | undefined => store.app.accounts.find((account) => account.id === id);
let indexed: SessionView[] = [];
let sessionsByKey = new Map<string, SessionView>();

export function findSession(key: string | null): SessionView | undefined {
  if (key === null) return undefined;
  // Every update brings a new array.
  if (indexed !== store.app.sessions) {
    indexed = store.app.sessions;
    sessionsByKey = new Map(indexed.map((session) => [session.key, session]));
  }
  return sessionsByKey.get(key);
}

/** Code Mode sessions and ordinary ones are never listed together. */
export const inMode = (session: SessionView): boolean => session.codeMode === store.app.settings.codeMode;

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

const COLORS = ['#7cc7b5', '#79a9e0', '#dfb45c', '#c195d8', '#e5978a', '#8fc27c', '#74c4c4', '#d8a07a'];
const colors = preferences.get<Record<string, number>>('accountColors', {});

/** Every account keeps its color, also when others are added or removed. */
export function accountColor(id: string): string {
  if (colors[id] === undefined) {
    const used = store.app.accounts.map((account) => colors[account.id]);
    const free = COLORS.findIndex((_, index) => !used.includes(index));
    colors[id] = free < 0 ? store.app.accounts.length % COLORS.length : free;
    preferences.set('accountColors', colors);
  }
  return COLORS[colors[id]!] ?? COLORS[0]!;
}
