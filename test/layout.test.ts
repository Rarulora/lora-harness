import { describe, expect, it } from 'vitest';
import {
  type Layout,
  activeTab,
  addTab,
  arrange,
  cycleTab,
  dropTab,
  emptyLayout,
  equalize,
  focusSide,
  hidePane,
  moveDivider,
  openBeside,
  place,
  readLayout,
  removeTab,
  reorderTab,
  replaceTab,
  selectTab,
  sideAt,
  splitOrZoom,
  swapTabs,
  tileAll,
  toggleZoom,
  visibleTabs,
} from '../src/renderer/layout';

const tabs = (...ids: string[]): Layout => ids.reduce(addTab, emptyLayout);
const three = tabs('a', 'b', 'c');
const grid = tileAll(tabs('a', 'b', 'c', 'd'));
const rect = (layout: Layout, tab: string) => {
  const { x, y, width, height } = arrange(layout).panes.get(tab)!;
  return [x, y, width, height].map((value) => Math.round(value * 1000) / 1000);
};
/** The panes must always cover the area exactly once. */
const area = (layout: Layout) => [...arrange(layout).panes.values()].reduce((sum, { width, height }) => sum + width * height, 0);

describe('tabs', () => {
  it('shows the newest tab and cycles through all of them', () => {
    expect(activeTab(three)).toBe('c');
    expect(visibleTabs(three)).toEqual(['c']);
    expect(activeTab(cycleTab(three, 1))).toBe('a');
    expect(activeTab(cycleTab(three, -1))).toBe('b');
  });

  it('changes the order in the tab bar only', () => {
    expect(reorderTab(three, 'c', 'a').tabs).toEqual(['c', 'a', 'b']);
    expect(reorderTab(three, 'a', null).tabs).toEqual(['b', 'c', 'a']);
    expect(visibleTabs(reorderTab(grid, 'd', 'a'))).toEqual(visibleTabs(grid));
  });

  it('shows a neighbour when the only pane closes', () => {
    expect(visibleTabs(removeTab(three, 'c'))).toEqual(['b']);
    expect(visibleTabs(removeTab(tabs('a'), 'a'))).toEqual([]);
  });
});

describe('panes', () => {
  it('opens tabs side by side and moves the focus instead of showing one twice', () => {
    const split = openBeside(three, 'a');
    expect(visibleTabs(split)).toEqual(['c', 'a']);
    expect(activeTab(split)).toBe('a');
    expect(visibleTabs(selectTab(split, 'c'))).toEqual(['c', 'a']);
    expect(visibleTabs(selectTab(split, 'b'))).toEqual(['c', 'b']);
  });

  it('shows any number of tabs in a grid', () => {
    expect(rect(grid, 'a')).toEqual([0, 0, 0.5, 0.5]);
    expect(rect(grid, 'd')).toEqual([0.5, 0.5, 0.5, 0.5]);
    const many = tileAll(tabs(...Array.from({ length: 11 }, (_, index) => `t${index}`)));
    expect(visibleTabs(many)).toHaveLength(11);
    expect(area(many)).toBeCloseTo(1);
  });

  it('gives a new tab its own pane once there are several', () => {
    const five = addTab(grid, 'e');
    expect(visibleTabs(five)).toHaveLength(5);
    expect(activeTab(five)).toBe('e');
    expect(area(five)).toBeCloseTo(1);
  });

  it('drops a pane at each side of another one', () => {
    const left = dropTab(grid, 'd', 'a', 'left');
    expect(rect(left, 'd')).toEqual([0, 0, 0.25, 0.5]);
    expect(rect(left, 'a')).toEqual([0.25, 0, 0.25, 0.5]);
    expect(rect(left, 'c')).toEqual([0, 0.5, 1, 0.5]);
    const below = dropTab(grid, 'd', 'a', 'bottom');
    expect(rect(below, 'd')).toEqual([0, 0.25, 0.5, 0.25]);
    expect(area(below)).toBeCloseTo(1);
    expect(dropTab(grid, 'a', 'a', 'left')).toBe(grid);
  });

  it('exchanges two panes, or lets a hidden tab take one over', () => {
    const swapped = swapTabs(grid, 'a', 'd');
    expect(rect(swapped, 'a')).toEqual(rect(grid, 'd'));
    expect(rect(swapped, 'd')).toEqual(rect(grid, 'a'));
    expect(visibleTabs(swapTabs(openBeside(three, 'a'), 'b', 'c'))).toEqual(['b', 'a']);
  });

  it('lets the neighbours take the space of a closed or hidden pane', () => {
    const closed = removeTab(grid, 'd');
    expect(rect(closed, 'c')).toEqual([0, 0.5, 1, 0.5]);
    const hidden = hidePane(grid, 'd');
    expect(hidden.tabs).toContain('d');
    expect(visibleTabs(hidden)).toEqual(['a', 'b', 'c']);
    expect(area(removeTab(closed, 'a'))).toBeCloseTo(1);
    expect(hidePane(three, 'c')).toBe(three);
  });

  it('places tabs where the pointer says', () => {
    expect(visibleTabs(place(three, 'x', { target: 'c', side: 'left' }))).toEqual(['x', 'c']);
    expect(visibleTabs(place(three, 'x', { target: 'c', side: 'center' }))).toEqual(['x']);
    expect(visibleTabs(place(emptyLayout, 'x', { target: null, side: 'center' }))).toEqual(['x']);
    expect([sideAt(0.05, 0.5), sideAt(0.95, 0.5), sideAt(0.5, 0.1), sideAt(0.5, 0.9), sideAt(0.5, 0.5)]).toEqual([
      'left',
      'right',
      'top',
      'bottom',
      'center',
    ]);
  });
});

describe('zoom', () => {
  it('fills the area and comes back to exactly the same arrangement', () => {
    const uneven = moveDivider(grid, { path: [0], index: 0 }, 0.2);
    const zoomed = toggleZoom(uneven, 'b');
    expect(visibleTabs(zoomed)).toEqual(['b']);
    expect(rect(zoomed, 'b')).toEqual([0, 0, 1, 1]);
    expect(toggleZoom(zoomed, 'b').root).toEqual(uneven.root);
  });

  it('keeps the arrangement while other tabs are looked at', () => {
    const other = selectTab(toggleZoom(grid, 'b'), 'c');
    expect(visibleTabs(other)).toEqual(['c']);
    expect(toggleZoom(other, 'c').root).toEqual(grid.root);
    const hidden = toggleZoom(toggleZoom(openBeside(three, 'a'), 'b'), 'b');
    expect(visibleTabs(hidden)).toEqual(['c', 'a']);
    expect(visibleTabs(hidden)).toContain(activeTab(hidden));
  });

  it('ends when its tab closes', () => {
    const closed = removeTab(toggleZoom(grid, 'b'), 'b');
    expect(closed.zoomed).toBeNull();
    expect(visibleTabs(closed)).toEqual(['a', 'c', 'd']);
    const hidden = removeTab(toggleZoom(openBeside(three, 'a'), 'b'), 'b');
    expect(visibleTabs(hidden)).toEqual(['c', 'a']);
    expect(visibleTabs(hidden)).toContain(activeTab(hidden));
  });

  it('splits one pane with the same key', () => {
    expect(visibleTabs(splitOrZoom(three))).toEqual(['c', 'a']);
    expect(visibleTabs(splitOrZoom(splitOrZoom(three)))).toEqual(['a']);
    expect(splitOrZoom(tabs('a'))).toEqual(tabs('a'));
  });
});

describe('sizes and focus', () => {
  it('moves one divider without touching the other panes, and never closes a pane', () => {
    const moved = moveDivider(grid, { path: [0], index: 0 }, 0.2);
    expect(rect(moved, 'a')).toEqual([0, 0, 0.7, 0.5]);
    expect(rect(moved, 'c')).toEqual(rect(grid, 'c'));
    expect(rect(moveDivider(grid, { path: [], index: 0 }, -5), 'a')[3]).toBe(0.08);
    expect(equalize(moved, [0]).root).toEqual(grid.root);
    expect(arrange(grid).dividers.map(({ path, index, direction }) => [path, index, direction])).toEqual([
      [[0], 0, 'row'],
      [[], 0, 'column'],
      [[1], 0, 'row'],
    ]);
  });

  it('moves the focus to the pane on that side', () => {
    const from = selectTab(grid, 'a');
    expect(activeTab(focusSide(from, 'right'))).toBe('b');
    expect(activeTab(focusSide(from, 'bottom'))).toBe('c');
    expect(activeTab(focusSide(from, 'left'))).toBe('a');
  });
});

describe('saved layouts', () => {
  it('come back unchanged and survive a resumed tab', () => {
    const saved = JSON.parse(JSON.stringify(toggleZoom(grid, 'b')));
    expect(readLayout(saved, grid.tabs)).toEqual(toggleZoom(grid, 'b'));
    const resumed = replaceTab(toggleZoom(grid, 'b'), 'b', 'x');
    expect(resumed).toMatchObject({ tabs: ['a', 'x', 'c', 'd'], focused: 'x', zoomed: 'x' });
    expect(visibleTabs(toggleZoom(resumed, 'x'))).toEqual(['a', 'x', 'c', 'd']);
  });

  it('fall back to plain tabs when they are damaged', () => {
    for (const saved of [null, 'x', { root: { direction: 'row', children: ['a', 'gone'], sizes: [0.5, 0.5] } }, { root: { direction: 'row', children: ['a', 'a'], sizes: [0.5, 0.5] } }]) {
      expect(visibleTabs(readLayout(saved, ['a', 'b']))).toEqual(['a']);
    }
    expect(readLayout(null, [])).toEqual(emptyLayout);
  });
});
