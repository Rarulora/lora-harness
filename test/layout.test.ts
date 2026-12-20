import { describe, expect, it } from 'vitest';
import { activeTab, addTab, cycleTab, emptyLayout, openBeside, removeTab, selectTab, toggleSplit, visibleTabs } from '../src/renderer/layout';

const three = ['a', 'b', 'c'].reduce(addTab, emptyLayout);

describe('layout', () => {
  it('shows the newest tab and cycles through all of them', () => {
    expect(activeTab(three)).toBe('c');
    expect(activeTab(cycleTab(three, 1))).toBe('a');
    expect(activeTab(cycleTab(three, -1))).toBe('b');
  });

  it('opens two tabs side by side and moves the focus instead of showing one twice', () => {
    const split = openBeside(three, 'a');
    expect(visibleTabs(split)).toEqual(['c', 'a']);
    expect(activeTab(split)).toBe('a');
    const back = selectTab(split, 'c');
    expect(visibleTabs(back)).toEqual(['c', 'a']);
    expect(activeTab(back)).toBe('c');
  });

  it('keeps the focused tab when the split closes', () => {
    const split = toggleSplit(three);
    expect(visibleTabs(split)).toEqual(['c', 'a']);
    expect(visibleTabs(toggleSplit(split))).toEqual(['a']);
  });

  it('fills a pane with a neighbour when its tab closes, and ends the split when none is left', () => {
    expect(visibleTabs(removeTab(openBeside(three, 'a'), 'a'))).toEqual(['c', 'b']);
    const two = removeTab(openBeside(three, 'a'), 'b');
    const one = removeTab(two, 'c');
    expect(one.split).toBe(false);
    expect(visibleTabs(one)).toEqual(['a']);
    expect(visibleTabs(removeTab(one, 'a'))).toEqual([]);
  });
});
