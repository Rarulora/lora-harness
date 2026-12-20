import '@xterm/xterm/css/xterm.css';
import './styles.css';
import '../shared/api';
import type { AppState } from '../shared/types';
import { dropMissingTabs, showTab, views } from './actions';
import { whatsNewDialog } from './dialogs';
import { restoreTabs } from './saved-tabs';
import { mountInbox } from './approvals';
import { mountMini } from './mini';
import { mountShortcuts } from './shortcuts';
import { mountSidebar } from './sidebar';
import { findAccount, render, store, t } from './store';
import { syncTheme } from './theme';
import { toast } from './toast';
import { mountTower } from './tower';
import { mountWorkspace } from './workspace';

let newsShown = false;

function applyState(state: AppState): void {
  const signingIn = [...store.tabs.values()].filter((tab) => tab.kind === 'login' && !findAccount(tab.accountId)?.signedIn);
  store.app = state;
  document.documentElement.lang = state.settings.language;
  syncTheme();
  for (const session of state.sessions) {
    const tab = session.tabId ? store.tabs.get(session.tabId) : undefined;
    if (tab) tab.sessionKey = session.key;
  }
  for (const { accountId } of signingIn) {
    const account = findAccount(accountId);
    if (account?.signedIn) toast(t('account.signedIn', { account: account.name }));
  }
  if (!state.indexing) dropMissingTabs();
  render();
  if (state.updatedFrom && !newsShown) {
    newsShown = true;
    void window.lora.markNewsSeen();
    void whatsNewDialog(state.updatedFrom);
  }
}

async function main(): Promise<void> {
  window.lora.onState((state) => applyState(JSON.parse(state) as AppState));
  window.lora.onTabData((tabId, data) => views.get(tabId)?.write(data));
  window.lora.onTabExit((tabId) => {
    const tab = store.tabs.get(tabId);
    if (tab) tab.exited = true;
    render();
  });
  window.lora.onFocusTab((tabId) => showTab(tabId));
  window.lora.onCodeModeMissing(() => toast(t('error.code-mode')));
  restoreTabs();
  mountSidebar();
  mountWorkspace();
  mountShortcuts();
  mountTower();
  mountInbox();
  mountMini();
  applyState(await window.lora.getState());
}

void main();