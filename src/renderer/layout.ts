/** Which tabs exist and which of them the one or two panes show. Pure functions, so it can be tested alone. */
export interface Layout {
  tabs: string[];
  /** The second pane only counts while `split` is true. */
  panes: [string | null, string | null];
  focused: 0 | 1;
  split: boolean;
}

export const emptyLayout: Layout = { tabs: [], panes: [null, null], focused: 0, split: false };

export const activeTab = (layout: Layout): string | null => layout.panes[layout.focused];

export const visibleTabs = (layout: Layout): string[] =>
  (layout.split ? layout.panes : [layout.panes[0]]).filter((tab): tab is string => tab !== null);

function withPane(layout: Layout, pane: 0 | 1, tab: string | null): Layout {
  const panes: Layout['panes'] = [...layout.panes];
  panes[pane] = tab;
  return { ...layout, panes };
}

/** Shows a tab in the focused pane, or moves the focus when the other pane already shows it. */
export function selectTab(layout: Layout, tab: string): Layout {
  if (!layout.tabs.includes(tab)) return layout;
  if (layout.split) {
    const other = layout.focused === 0 ? 1 : 0;
    if (layout.panes[other] === tab) return { ...layout, focused: other };
  }
  return withPane(layout, layout.focused, tab);
}

export const addTab = (layout: Layout, tab: string): Layout => selectTab({ ...layout, tabs: [...layout.tabs, tab] }, tab);

/** Shows a tab next to the current one. */
export function openBeside(layout: Layout, tab: string): Layout {
  if (!layout.tabs.includes(tab)) return layout;
  if (!layout.split) {
    if (layout.panes[0] === null || layout.panes[0] === tab) return selectTab(layout, tab);
    return { ...layout, split: true, panes: [layout.panes[0], tab], focused: 1 };
  }
  const other = layout.focused === 0 ? 1 : 0;
  if (layout.panes[layout.focused] === tab) return layout;
  return { ...withPane(layout, other, tab), focused: other };
}

/** Splits the view with the next tab that is not visible yet, or goes back to the focused pane alone. */
export function toggleSplit(layout: Layout): Layout {
  if (layout.split) return { ...layout, split: false, panes: [activeTab(layout) ?? layout.panes[0] ?? layout.panes[1], null], focused: 0 };
  const index = layout.panes[0] ? layout.tabs.indexOf(layout.panes[0]) : -1;
  const next = [...layout.tabs.slice(index + 1), ...layout.tabs.slice(0, Math.max(index, 0))][0] ?? null;
  return { ...layout, split: true, panes: [layout.panes[0], next], focused: 1 };
}

export function removeTab(layout: Layout, tab: string): Layout {
  const index = layout.tabs.indexOf(tab);
  if (index < 0) return layout;
  const tabs = layout.tabs.filter((id) => id !== tab);
  let next: Layout = { ...layout, tabs };
  for (const pane of [0, 1] as const) {
    if (next.panes[pane] !== tab) continue;
    const shown = next.panes[pane === 0 ? 1 : 0];
    const candidates = [tabs[index], tabs[index - 1], ...tabs].filter((id): id is string => id !== undefined && id !== shown);
    next = withPane(next, pane, candidates[0] ?? null);
  }
  if (next.split && (next.panes[0] === null || next.panes[1] === null)) {
    next = { ...next, split: false, panes: [next.panes[0] ?? next.panes[1], null], focused: 0 };
  }
  return next;
}

export function cycleTab(layout: Layout, step: 1 | -1): Layout {
  if (layout.tabs.length < 2) return layout;
  const current = activeTab(layout);
  const index = current ? layout.tabs.indexOf(current) : 0;
  return selectTab(layout, layout.tabs[(index + step + layout.tabs.length) % layout.tabs.length]!);
}
