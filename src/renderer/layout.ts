/** Which tabs exist, how the visible ones share the screen, and which one has the keyboard. Pure functions, so it can be tested alone. */
export type Side = 'left' | 'right' | 'top' | 'bottom';

/** Panes next to each other (row) or below each other (column). The sizes are fractions that add up to 1. */
export interface Split {
  direction: 'row' | 'column';
  children: Branch[];
  sizes: number[];
}

/** A tab id, or a split that holds more of them. */
export type Branch = string | Split;

export interface Layout {
  tabs: string[];
  root: Branch | null;
  focused: string | null;
  /** This tab fills the whole area. The arrangement below it stays as it was. */
  zoomed: string | null;
}

/** Fractions of the whole area. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Divider extends Rect {
  direction: Split['direction'];
  /** Where the split is in the tree, and which of its children the divider follows. */
  path: number[];
  index: number;
  /** The length of the whole split along its direction. */
  extent: number;
}

/** Where to put a tab: as an ordinary tab, next to the focused pane, or at a pane chosen with the pointer. */
export type Placement = 'tab' | 'beside' | { target: string | null; side: Side | 'center' };

/** The area is usually wider than high. Used only to choose how to divide a pane. */
const ASPECT = 1.6;
const MIN_SIZE = 0.08;
const EDGE = 0.28;

export const emptyLayout: Layout = { tabs: [], root: null, focused: null, zoomed: null };

const leaves = (branch: Branch | null): string[] =>
  branch === null ? [] : typeof branch === 'string' ? [branch] : branch.children.flatMap(leaves);

export const activeTab = (layout: Layout): string | null => layout.focused;
export const paneTabs = (layout: Layout): string[] => leaves(layout.root);
export const visibleTabs = (layout: Layout): string[] => (layout.zoomed ? [layout.zoomed] : leaves(layout.root));

function rename(branch: Branch, change: (tab: string) => string): Branch {
  if (typeof branch === 'string') return change(branch);
  return { ...branch, children: branch.children.map((child) => rename(child, change)) };
}

function insert(branch: Branch, target: string, tab: string, side: Side): Branch {
  const direction = side === 'left' || side === 'right' ? 'row' : 'column';
  const before = side === 'left' || side === 'top';
  if (branch === target) return { direction, children: before ? [tab, target] : [target, tab], sizes: [0.5, 0.5] };
  if (typeof branch === 'string') return branch;
  const index = branch.children.indexOf(target);
  if (index < 0 || branch.direction !== direction) {
    return { ...branch, children: branch.children.map((child) => insert(child, target, tab, side)) };
  }
  const half = branch.sizes[index]! / 2;
  return {
    ...branch,
    children: branch.children.toSpliced(before ? index : index + 1, 0, tab),
    sizes: branch.sizes.toSpliced(index, 1, half, half),
  };
}

/** Takes a tab out. Its neighbours share the space, and a split with one child left disappears. */
function prune(branch: Branch | null, tab: string): Branch | null {
  if (branch === null || branch === tab) return null;
  if (typeof branch === 'string') return branch;
  const children: Branch[] = [];
  const sizes: number[] = [];
  for (const [index, child] of branch.children.entries()) {
    const kept = prune(child, tab);
    const size = branch.sizes[index]!;
    if (kept === null) continue;
    if (typeof kept !== 'string' && kept.direction === branch.direction) {
      children.push(...kept.children);
      sizes.push(...kept.sizes.map((inner) => inner * size));
    } else {
      children.push(kept);
      sizes.push(size);
    }
  }
  if (children.length < 2) return children[0] ?? null;
  const total = sizes.reduce((sum, size) => sum + size, 0);
  return { ...branch, children, sizes: sizes.map((size) => size / total) };
}

function measure(branch: Branch, rect: Rect, path: number[], panes: Map<string, Rect>, dividers: Divider[]): void {
  if (typeof branch === 'string') return void panes.set(branch, rect);
  const row = branch.direction === 'row';
  const extent = row ? rect.width : rect.height;
  let offset = row ? rect.x : rect.y;
  for (const [index, child] of branch.children.entries()) {
    const length = branch.sizes[index]! * extent;
    const own = row ? { ...rect, x: offset, width: length } : { ...rect, y: offset, height: length };
    measure(child, own, [...path, index], panes, dividers);
    offset += length;
    if (index === branch.children.length - 1) continue;
    const line = row ? { ...rect, x: offset, width: 0 } : { ...rect, y: offset, height: 0 };
    dividers.push({ ...line, direction: branch.direction, path, index, extent });
  }
}

/** Where every visible pane and every line between two panes goes. */
export function arrange(layout: Layout): { panes: Map<string, Rect>; dividers: Divider[] } {
  const panes = new Map<string, Rect>();
  const dividers: Divider[] = [];
  const all = { x: 0, y: 0, width: 1, height: 1 };
  if (layout.zoomed) panes.set(layout.zoomed, all);
  else if (layout.root) measure(layout.root, all, [], panes, dividers);
  return { panes, dividers };
}

const longSide = ({ width, height }: Rect): Side => (width * ASPECT >= height ? 'right' : 'bottom');

/** Shows a tab: moves the focus when it is visible, otherwise it takes the place of the focused pane. */
export function selectTab(layout: Layout, tab: string): Layout {
  if (!layout.tabs.includes(tab)) return layout;
  if (layout.zoomed) return { ...layout, zoomed: tab, focused: tab };
  const { root, focused } = layout;
  if (root === null || focused === null) return { ...layout, root: tab, focused: tab };
  if (leaves(root).includes(tab)) return { ...layout, focused: tab };
  return { ...layout, root: rename(root, (id) => (id === focused ? tab : id)), focused: tab };
}

/** Adds a tab. Next to several panes it gets a pane of its own, taken from the largest one. */
export function addTab(layout: Layout, tab: string): Layout {
  const next = { ...layout, tabs: [...layout.tabs, tab] };
  const panes = [...arrange({ ...layout, zoomed: null }).panes];
  if (panes.length < 2) return selectTab(next, tab);
  const [target, rect] = panes.reduce((best, pane) => (pane[1].width * pane[1].height > best[1].width * best[1].height + 1e-9 ? pane : best));
  return { ...next, root: insert(layout.root!, target, tab, longSide(rect)), focused: tab, zoomed: layout.zoomed && tab };
}

/** Puts a tab at one side of a pane, wherever it was before. */
export function dropTab(layout: Layout, tab: string, target: string, side: Side): Layout {
  if (!layout.tabs.includes(tab) || tab === target) return layout;
  if (!leaves(layout.root).includes(target)) return selectTab(layout, tab);
  return { ...layout, root: insert(prune(layout.root, tab)!, target, tab, side), focused: tab, zoomed: null };
}

/** Exchanges two panes. A tab without a pane takes the place of the other one. */
export function swapTabs(layout: Layout, tab: string, target: string): Layout {
  if (!layout.tabs.includes(tab) || tab === target) return layout;
  if (layout.zoomed || !leaves(layout.root).includes(target)) return selectTab(layout, tab);
  const swap = (id: string) => (id === tab ? target : id === target ? tab : id);
  return { ...layout, root: rename(layout.root!, swap), focused: tab };
}

/** Shows a tab next to the focused pane. */
export function openBeside(layout: Layout, tab: string): Layout {
  const { focused, root } = layout;
  if (focused === null || root === tab || leaves(root).includes(tab)) return selectTab({ ...layout, zoomed: null }, tab);
  const rect = arrange({ ...layout, zoomed: null }).panes.get(focused);
  return rect ? dropTab(layout, tab, focused, longSide(rect)) : selectTab({ ...layout, zoomed: null }, tab);
}

export function place(layout: Layout, tab: string, placement: Placement): Layout {
  const known = layout.tabs.includes(tab);
  if (placement === 'tab') return known ? selectTab(layout, tab) : addTab(layout, tab);
  const next = known ? layout : { ...layout, tabs: [...layout.tabs, tab] };
  if (placement === 'beside') return openBeside(next, tab);
  const { target, side } = placement;
  if (target === null) return selectTab(next, tab);
  return side === 'center' ? swapTabs(next, tab, target) : dropTab(next, tab, target, side);
}

/** Gives the whole area to one tab, or brings the arrangement back exactly as it was. */
export function toggleZoom(layout: Layout, tab: string | null = layout.focused): Layout {
  if (tab === null || !layout.tabs.includes(tab)) return layout;
  const panes = leaves(layout.root);
  if (layout.zoomed === tab) return { ...layout, zoomed: null, focused: panes.includes(tab) ? tab : (panes[0] ?? null) };
  return panes.length < 2 ? selectTab(layout, tab) : { ...layout, zoomed: tab, focused: tab };
}

/** One pane: shows the next tab beside it. Several panes: zooms the focused one in or out. */
export function splitOrZoom(layout: Layout): Layout {
  const panes = leaves(layout.root);
  if (panes.length > 1) return toggleZoom(layout);
  const index = layout.tabs.indexOf(panes[0] ?? '');
  const next = [...layout.tabs.slice(index + 1), ...layout.tabs.slice(0, Math.max(index, 0))][0];
  return next === undefined ? layout : openBeside(layout, next);
}

/** Shows every tab at once, in rows of about equal length. */
export function tileAll(layout: Layout): Layout {
  const { tabs } = layout;
  const columns = Math.ceil(Math.sqrt(tabs.length));
  const group = (direction: Split['direction'], children: Branch[]): Branch =>
    children.length === 1 ? children[0]! : { direction, children, sizes: children.map(() => 1 / children.length) };
  const rows: Branch[] = [];
  for (let start = 0; start < tabs.length; start += columns) rows.push(group('row', tabs.slice(start, start + columns)));
  return { ...layout, root: rows.length ? group('column', rows) : null, zoomed: null, focused: layout.focused ?? tabs[0] ?? null };
}

/** The pane that gets the focus when `tab` goes away. */
function successor(root: Branch | null, tab: string): string | null {
  const panes = leaves(root);
  const index = panes.indexOf(tab);
  return panes[index + 1] ?? panes[index - 1] ?? null;
}

/** Takes the pane away and keeps the tab. The last pane stays. */
export function hidePane(layout: Layout, tab: string): Layout {
  const panes = leaves(layout.root);
  if (!panes.includes(tab) || panes.length < 2) return layout;
  const focused = layout.focused === tab ? successor(layout.root, tab) : layout.focused;
  return { ...layout, root: prune(layout.root, tab), focused, zoomed: layout.zoomed === tab ? null : layout.zoomed };
}

export function removeTab(layout: Layout, tab: string): Layout {
  const index = layout.tabs.indexOf(tab);
  if (index < 0) return layout;
  const tabs = layout.tabs.filter((id) => id !== tab);
  if (layout.root === tab) {
    const next = tabs[index] ?? tabs[index - 1] ?? null;
    return { tabs, root: next, focused: next, zoomed: null };
  }
  const hidden = { ...hidePane(layout, tab), tabs };
  if (hidden.zoomed !== tab) return hidden;
  return { ...hidden, zoomed: null, focused: leaves(hidden.root)[0] ?? null };
}

/** A resumed session gets a new tab id in the same place. */
export function replaceTab(layout: Layout, tab: string, next: string): Layout {
  const swap = <T extends string | null>(id: T) => (id === tab ? next : id);
  return {
    tabs: layout.tabs.map(swap),
    root: layout.root === null ? null : rename(layout.root, swap),
    focused: swap(layout.focused),
    zoomed: swap(layout.zoomed),
  };
}

/** Moves a tab in the tab bar, in front of `before` or to the end. */
export function reorderTab(layout: Layout, tab: string, before: string | null): Layout {
  if (tab === before || !layout.tabs.includes(tab)) return layout;
  const others = layout.tabs.filter((id) => id !== tab);
  const index = before === null ? -1 : others.indexOf(before);
  return { ...layout, tabs: others.toSpliced(index < 0 ? others.length : index, 0, tab) };
}

export function cycleTab(layout: Layout, step: 1 | -1): Layout {
  if (layout.tabs.length < 2) return layout;
  const index = layout.focused ? layout.tabs.indexOf(layout.focused) : 0;
  return selectTab(layout, layout.tabs[(index + step + layout.tabs.length) % layout.tabs.length]!);
}

function changeSplit(branch: Branch, path: number[], change: (split: Split) => Split): Branch {
  if (typeof branch === 'string') return branch;
  const [index, ...rest] = path;
  if (index === undefined) return change(branch);
  return { ...branch, children: branch.children.map((child, at) => (at === index ? changeSplit(child, rest, change) : child)) };
}

/** Moves a divider by a fraction of its split. Only the two panes next to it change. */
export function moveDivider(layout: Layout, { path, index }: Pick<Divider, 'path' | 'index'>, by: number): Layout {
  if (layout.root === null) return layout;
  const root = changeSplit(layout.root, path, (split) => {
    const [first, second] = [split.sizes[index], split.sizes[index + 1]];
    if (first === undefined || second === undefined) return split;
    const least = Math.min(MIN_SIZE, first, second);
    const size = Math.min(first + second - least, Math.max(least, first + by));
    return { ...split, sizes: split.sizes.toSpliced(index, 2, size, first + second - size) };
  });
  return { ...layout, root };
}

/** Gives all panes of one split the same size. */
export function equalize(layout: Layout, path: number[]): Layout {
  if (layout.root === null) return layout;
  return { ...layout, root: changeSplit(layout.root, path, (split) => ({ ...split, sizes: split.sizes.map(() => 1 / split.sizes.length) })) };
}

/** Moves the focus to the closest pane on one side. */
export function focusSide(layout: Layout, side: Side): Layout {
  const { panes } = arrange(layout);
  const from = layout.focused ? panes.get(layout.focused) : undefined;
  if (!from) return layout;
  const middle = ({ x, y, width, height }: Rect) => ({ x: x + width / 2, y: y + height / 2 });
  const start = middle(from);
  let best: { tab: string; distance: number } | null = null;
  for (const [tab, rect] of panes) {
    const end = middle(rect);
    const horizontal = side === 'left' || side === 'right';
    const ahead = { left: start.x - end.x, right: end.x - start.x, top: start.y - end.y, bottom: end.y - start.y }[side];
    const touches = horizontal
      ? rect.y < from.y + from.height - 1e-9 && from.y < rect.y + rect.height - 1e-9
      : rect.x < from.x + from.width - 1e-9 && from.x < rect.x + rect.width - 1e-9;
    if (ahead <= 1e-9 || !touches) continue;
    const distance = ahead + Math.abs(horizontal ? end.y - start.y : end.x - start.x) / 10;
    if (!best || distance < best.distance) best = { tab, distance };
  }
  return best ? { ...layout, focused: best.tab } : layout;
}

/** Which part of a pane the pointer is over, with x and y from 0 to 1. */
export function sideAt(x: number, y: number): Side | 'center' {
  const distances: [Side, number][] = [
    ['left', x],
    ['right', 1 - x],
    ['top', y],
    ['bottom', 1 - y],
  ];
  const [side, distance] = distances.reduce((best, entry) => (entry[1] < best[1] ? entry : best));
  return distance > EDGE ? 'center' : side;
}

function isBranch(value: unknown, tabs: string[]): value is Branch {
  if (typeof value === 'string') return tabs.includes(value);
  const split = value as Partial<Split> | null;
  return (
    typeof split === 'object' &&
    split !== null &&
    (split.direction === 'row' || split.direction === 'column') &&
    Array.isArray(split.children) &&
    split.children.length > 1 &&
    Array.isArray(split.sizes) &&
    split.sizes.length === split.children.length &&
    split.sizes.every((size) => typeof size === 'number' && size > 0) &&
    split.children.every((child) => isBranch(child, tabs))
  );
}

/** Reads a layout saved by an earlier run. Anything that does not fit becomes plain tabs. */
export function readLayout(saved: unknown, tabs: string[]): Layout {
  const value = (saved ?? {}) as Partial<Layout>;
  const root = isBranch(value.root, tabs) ? value.root : null;
  const panes = leaves(root);
  if (!root || new Set(panes).size !== panes.length) return { tabs, root: tabs[0] ?? null, focused: tabs[0] ?? null, zoomed: null };
  const zoomed = value.zoomed && tabs.includes(value.zoomed) && panes.length > 1 ? value.zoomed : null;
  const focused = zoomed ?? (value.focused && panes.includes(value.focused) ? value.focused : panes[0]!);
  return { tabs, root, focused, zoomed };
}
