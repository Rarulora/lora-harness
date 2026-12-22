import { changeSettings, render, store } from './store';

export type Panel = 'sessions' | 'changes';

export const isPanelShown = (panel: Panel): boolean => !store.app.settings.sidebarHidden && store.panel === panel;

export function showPanel(panel: Panel): void {
  store.panel = panel;
  if (store.app.settings.sidebarHidden) void changeSettings({ sidebarHidden: false });
  else render();
}

export const toggleSidebar = (): void => void changeSettings({ sidebarHidden: !store.app.settings.sidebarHidden });

/** A second click on the button of the open panel closes the sidebar. */
export const togglePanel = (panel: Panel): void => (isPanelShown(panel) ? toggleSidebar() : showPanel(panel));
