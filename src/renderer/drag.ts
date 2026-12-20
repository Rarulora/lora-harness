import { openSession, showTab } from './actions';
import { h } from './dom';
import { type Placement, reorderTab, sideAt } from './layout';
import { findSession, render, store } from './store';

export type DragItem = { tabId: string } | { sessionKey: string };

const THRESHOLD = 6;
const contains = (box: DOMRect, x: number, y: number) => x >= box.left && x < box.right && y >= box.top && y < box.bottom;

/** What happens when the pointer is released here, and the area to highlight for it. */
interface Aim {
  box: { left: number; top: number; width: number; height: number };
  drop: () => void;
}

const ownTab = (item: DragItem) => ('tabId' in item ? item.tabId : (findSession(item.sessionKey)?.tabId ?? null));

function put(item: DragItem, placement: Placement): void {
  if ('tabId' in item) showTab(item.tabId, placement);
  else void openSession(item.sessionKey, placement);
}

function aimAtTabs(item: DragItem, x: number, bar: DOMRect): Aim {
  const tabs = [...document.querySelectorAll<HTMLElement>('#tabbar .tab')];
  const next = tabs.find((tab) => {
    const { left, width } = tab.getBoundingClientRect();
    return x < left + width / 2;
  });
  const left = next ? next.getBoundingClientRect().left : (tabs.at(-1)?.getBoundingClientRect().right ?? bar.left);
  const drop = () => {
    if (!('tabId' in item)) return put(item, 'tab');
    store.layout = reorderTab(store.layout, item.tabId, next?.dataset.tab ?? null);
    render();
  };
  return { box: { left: left - 1, top: bar.top, width: 2, height: bar.height }, drop };
}

function aim(item: DragItem, x: number, y: number): Aim | null {
  const bar = document.getElementById('tabbar')!.getBoundingClientRect();
  if (contains(bar, x, y)) return aimAtTabs(item, x, bar);
  const area = document.getElementById('panes')!.getBoundingClientRect();
  if (!contains(area, x, y)) return null;
  for (const pane of document.querySelectorAll<HTMLElement>('.pane:not([hidden])')) {
    const box = pane.getBoundingClientRect();
    if (!contains(box, x, y)) continue;
    const target = pane.dataset.tab!;
    if (target === ownTab(item)) return null;
    const side = sideAt((x - box.left) / box.width, (y - box.top) / box.height);
    const half = { left: box.left, top: box.top, width: box.width, height: box.height };
    if (side === 'left' || side === 'right') half.width /= 2;
    if (side === 'top' || side === 'bottom') half.height /= 2;
    if (side === 'right') half.left += half.width;
    if (side === 'bottom') half.top += half.height;
    return { box: half, drop: () => put(item, { target, side }) };
  }
  return { box: area, drop: () => put(item, 'tab') };
}

/**
 * Starts dragging once the pointer has moved a little, so clicks still work. It uses pointer events instead of
 * the browser's drag and drop, which the terminals need for files.
 */
export function beginDrag(down: PointerEvent, item: DragItem, label: string, source: HTMLElement): void {
  if (down.button !== 0) return;
  const ghost = h('div', { className: 'drag-label' }, label);
  const preview = h('div', { className: 'drop-preview' });
  let active = false;
  let target: Aim | null = null;

  const move = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return;
    if (!active) {
      if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < THRESHOLD) return;
      active = true;
      source.setPointerCapture(down.pointerId);
      document.body.classList.add('dragging');
      document.body.append(preview, ghost);
    }
    target = aim(item, event.clientX, event.clientY);
    ghost.style.transform = `translate(${event.clientX + 12}px, ${event.clientY + 12}px)`;
    preview.hidden = target === null;
    if (target) for (const [name, value] of Object.entries(target.box)) if (typeof value === 'number') preview.style.setProperty(name, `${value}px`);
  };
  const stop = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', release);
    removeEventListener('pointercancel', stop);
    removeEventListener('keydown', onKey, true);
    document.body.classList.remove('dragging');
    ghost.remove();
    preview.remove();
  };
  const release = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return;
    stop();
    if (active) target?.drop();
  };
  const onKey = (event: KeyboardEvent) => {
    if (!active || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    stop();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', release);
  addEventListener('pointercancel', stop);
  addEventListener('keydown', onKey, true);
}
