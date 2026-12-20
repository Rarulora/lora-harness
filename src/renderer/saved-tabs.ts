import { readLayout, removeTab } from './layout';
import { type UiTab, preferences, store } from './store';

type SavedTab = Pick<UiTab, 'id' | 'accountId' | 'sessionKey'>;

const NAME = 'openTabs';
let saved = '';

/** Remembers the open sessions and their arrangement. Sign-in tabs are not worth coming back to. */
export function saveTabs(): void {
  const tabs: SavedTab[] = [];
  let { layout } = store;
  for (const id of store.layout.tabs) {
    const tab = store.tabs.get(id);
    if (tab?.sessionKey) tabs.push({ id, accountId: tab.accountId, sessionKey: tab.sessionKey });
    // A pane without a saved tab would make the whole arrangement unreadable.
    else layout = removeTab(layout, id);
  }
  const value = { tabs, layout };
  const text = JSON.stringify(value);
  if (text === saved) return;
  saved = text;
  preferences.set(NAME, value);
}

/** Puts the tabs of the last run back where they were. Nothing starts until the user asks for it. */
export function restoreTabs(): void {
  const { tabs, layout } = preferences.get<{ tabs: SavedTab[]; layout: unknown }>(NAME, { tabs: [], layout: null });
  for (const { id, accountId, sessionKey } of tabs) {
    store.tabs.set(id, { id, accountId, sessionKey, kind: 'session', exited: true, restored: true, cwd: undefined });
  }
  store.layout = readLayout(layout, tabs.map(({ id }) => id));
}
