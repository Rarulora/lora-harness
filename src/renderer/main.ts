import '@xterm/xterm/css/xterm.css';
import './styles.css';
import '../shared/api';
import type { AppState } from '../shared/types';
import { showTab, views } from './actions';
import { mountShortcuts } from './shortcuts';
import { mountSidebar } from './sidebar';
import { findAccount, render, store, t } from './store';
import { toast } from './toast';
import { mountWorkspace } from './workspace';

function applyState(state: AppState): void {
  const signingIn = [...store.tabs.values()].filter((tab) => tab.kind === 'login' && !findAccount(tab.accountId)?.signedIn);
  store.app = state;
  document.documentElement.lang = state.settings.language;
  for (const session of state.sessions) {
    const tab = session.tabId ? store.tabs.get(session.tabId) : undefined;
    if (tab) tab.sessionKey = session.key;
  }
  for (const { accountId } of signingIn) {
    const account = findAccount(accountId);
    if (account?.signedIn) toast(t('account.signedIn', { account: account.name }));
  }
  render();
}

async function main(): Promise<void> {
  window.lora.onState(applyState);
  window.lora.onTabData((tabId, data) => views.get(tabId)?.write(data));
  window.lora.onTabExit((tabId) => {
    const tab = store.tabs.get(tabId);
    if (tab) tab.exited = true;
    render();
  });
  window.lora.onFocusTab((tabId) => showTab(tabId));
  mountSidebar();
  mountWorkspace();
  mountShortcuts();
  applyState(await window.lora.getState());
}

void main();
