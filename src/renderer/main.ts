import '@xterm/xterm/css/xterm.css';
import './styles.css';
import './motion.css';
import './orchestra.css';
import '../shared/api';
import type { AppState } from '../shared/types';
import { dropMissingTabs, showTab, views } from './actions';
import { whatsNewDialog } from './dialogs';
import { restoreTabs } from './saved-tabs';
import { mountInbox } from './approvals';
import { mountChanges } from './changes';
import { openGuide } from './guide';
import { mountMini } from './mini';
import { feel } from './pulse';
import { mountOrchestra, orchestraOf, showOrchestra } from './orchestra';
import { mountRail } from './rail';
import { mountShortcuts } from './shortcuts';
import { mountSidebar } from './sidebar';
import { findAccount, onRender, render, store, t } from './store';
import { mountStatusBar } from './statusbar';
import { syncAppearance } from './theme';
import { toast } from './toast';
import { mountTower } from './tower';
import { mountWorkspace } from './workspace';

let newsShown = false;
let guideShown = false;
let reported = 0;
const MAX_REPORTS = 20;

/** The same mistake can happen on every update, so only the first ones are written down. */
function report(error: unknown): void {
  if (reported++ < MAX_REPORTS) window.lora.reportError(error instanceof Error ? (error.stack ?? error.message) : String(error));
}

function applyState(state: AppState): void {
  const signingIn = [...store.tabs.values()].filter((tab) => tab.kind === 'login' && !findAccount(tab.accountId)?.signedIn);
  store.app = state;
  document.documentElement.lang = state.settings.language;
  syncAppearance();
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
  if (state.firstRun && !guideShown) {
    guideShown = true;
    void openGuide();
  }
}

async function main(): Promise<void> {
  addEventListener('error', (event) => report(event.error ?? event.message));
  addEventListener('unhandledrejection', (event) => report(event.reason));
  window.lora.onState((state) => applyState(JSON.parse(state) as AppState));
  window.lora.onTabData((tabId, data) => {
    views.get(tabId)?.write(data);
    feel(tabId, data.length);
  });
  window.lora.onTabExit((tabId) => {
    const tab = store.tabs.get(tabId);
    if (tab) tab.exited = true;
    render();
  });
  window.lora.onFocusTab((tabId) => {
    const key = store.app.sessions.find((session) => session.tabId === tabId)?.key;
    const orchestra = key === undefined ? undefined : orchestraOf(key);
    if (orchestra) return showOrchestra(orchestra.id);
    showTab(tabId);
  });
  window.lora.onCodeModeMissing(() => toast(t('error.code-mode')));
  restoreTabs();
  onRender(syncAppearance);
  mountRail();
  mountSidebar();
  mountChanges();
  mountWorkspace();
  mountShortcuts();
  mountTower();
  mountOrchestra();
  mountInbox();
  mountMini();
  mountStatusBar();
  applyState(await window.lora.getState());
}

void main();