import { accountTag } from './account-label';
import { isLimitReached, suggestAccount } from '../shared/limits';
import { closeTab, focusTerminal, handoffSession, newSession, planContinue, resumeAll, resumeTab, showTab, views, watches } from './actions';
import { toggleInbox, waitingApprovals } from './approvals';
import { ChatView } from './chat-view';
import { contextMeter } from './context-meter';
import { type Part, drawParts, h, part } from './dom';
import { beginDrag } from './drag';
import { type Divider, type Layout, activeTab, arrange, equalize, moveDivider, splitOrZoom, tileAll, toggleZoom, visibleTabs } from './layout';
import { clock } from './format';
import { drawHome } from './home';
import { mountHomeScene, showHomeScene } from './home-scene';
import { withKeys } from './keys';
import { emptyRings } from './limit-rings';
import { openMenu } from './menu';
import { enterCards, enterPane } from './motion';
import { pulseLine } from './pulse';
import { saveTabs } from './saved-tabs';
import { tabMenu } from './session-menu';
import { statusMark } from './status';
import { type UiTab, findAccount, findSession, onRender, render, store, t, tabTitle } from './store';

const FIT_DELAY_MS = 40;

const tabbar = document.getElementById('tabbar')!;
const panes = document.getElementById('panes')!;
const placeholder = h('div', { className: 'home-host', hidden: true });

/** Each tab keeps one pane for its whole life. Moving and resizing only changes its position, so no terminal is built again. */
interface Pane {
  element: HTMLElement;
  head: HTMLElement;
  body: HTMLElement;
  notice: HTMLElement;
}
const drawn = new Map<string, Pane>();
const lines: HTMLElement[] = [];
let dividers: Divider[] = [];

const percent = (fraction: number) => `${fraction * 100}%`;

function setLayout(layout: Layout): void {
  store.layout = layout;
  focusTerminal();
}

export const switchSplit = (): void => setLayout(splitOrZoom(store.layout));
export const showAll = (): void => setLayout(tileAll(store.layout));

function focusPane(id: string): void {
  if (store.layout.focused === id || !visibleTabs(store.layout).includes(id)) return;
  store.layout = { ...store.layout, focused: id };
  render();
}

// ---- tab bar ----

let pressed = false;
let beforeClick: Layout = store.layout;

const strip = h('div', { className: 'tabs', role: 'tablist' });

function tabElement(tab: UiTab, active: boolean, visible: boolean): HTMLElement {
  const title = tabTitle(tab);
  const session = findSession(tab.sessionKey);
  return h(
    'div',
    { className: `tab${active ? ' active' : ''}${visible ? ' visible' : ''}${tab.restored ? ' restored' : ''}`, data: { tab: tab.id }, title },
    h(
      'button',
      { className: 'tab-open', role: 'tab', 'aria-selected': String(active), data: { focus: tab.id } },
      statusMark(session),
      h('span', { className: 'title' }, title),
      accountTag(tab.accountId),
      contextMeter(session),
    ),
    h('button', { className: 'tab-close', 'aria-label': t('tab.close'), title: t('tab.close') }, '×'),
  );
}

function drawTabs(): void {
  // Replacing the tabs under a pressed pointer would swallow the click.
  if (pressed) return;
  const { layout, tabs } = store;
  const visible = new Set(visibleTabs(layout));
  const active = activeTab(layout);
  const open = layout.tabs.map((id) => tabs.get(id)).filter((tab) => tab !== undefined);
  drawParts(strip, open.map((tab) => part(tab.id, tabElement(tab, tab.id === active, visible.has(tab.id)))), true);

  const waiting = open.filter((tab) => tab.restored).length;
  const bar: Part[] = [
    { key: 'tabs', sign: '', build: () => strip },
    part('new', h('button', { className: 'bar-button', 'aria-label': t('sidebar.newSession'), title: withKeys(t('sidebar.newSession'), 'newSession'), onClick: () => void newSession() }, '+')),
  ];
  // The tool rail has this button too, unless the user has hidden it there.
  const inRail = store.app.settings.railParts.some(({ id, visible: shown }) => id === 'inbox' && shown);
  const approvals = inRail ? 0 : waitingApprovals().length;
  if (approvals) {
    const label = t('inbox.button', { count: approvals });
    bar.push(
      part(
        'inbox',
        h('button', { className: 'bar-button inbox-button', title: withKeys(t('inbox.title'), 'inbox'), onClick: toggleInbox }, h('span', { className: 'inbox-dot' }), label),
      ),
    );
  }
  if (waiting > 1) {
    const label = t('tab.resumeAll', { count: waiting });
    bar.push(part('resume', h('button', { className: 'bar-button resume-all', disabled: store.app.indexing, onClick: () => void resumeAll() }, label)));
  }
  bar.push(part('drag', h('span', { className: 'drag' })));
  if (layout.tabs.length > 1) {
    const label = withKeys(t('tab.showAll'), 'showAll');
    bar.push(part('tile', h('button', { className: 'bar-button tile-icon', 'aria-label': label, title: label, onClick: showAll })));
  }
  drawParts(tabbar, bar);
}

const tabAt = (event: Event) => (event.target as HTMLElement).closest<HTMLElement>('.tab')?.dataset.tab;

/** The tabs are drawn again all the time, so the bar itself listens. */
function listenToTabs(): void {
  tabbar.addEventListener('pointerdown', (event) => {
    const id = tabAt(event);
    if (!id) return;
    pressed = true;
    const tab = store.tabs.get(id);
    if (tab && !(event.target as HTMLElement).closest('.tab-close')) beginDrag(event, { tabId: id }, tabTitle(tab), tabbar);
  });
  const release = () => {
    if (!pressed) return;
    // The click event comes right after this one.
    setTimeout(() => {
      pressed = false;
      drawTabs();
    });
  };
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);
  tabbar.addEventListener('click', (event) => {
    const id = tabAt(event);
    if (!id) return;
    if ((event.target as HTMLElement).closest('.tab-close')) return void closeTab(id);
    // The first click of a double click may already have put the tab into a pane.
    if (event.detail === 2) return setLayout(toggleZoom(beforeClick, id));
    beforeClick = store.layout;
    showTab(id);
  });
  tabbar.addEventListener('auxclick', (event) => {
    const id = tabAt(event);
    if (id && event.button === 1) void closeTab(id);
  });
  tabbar.addEventListener('contextmenu', (event) => {
    const id = tabAt(event);
    if (id) openMenu(event.clientX, event.clientY, tabMenu(id));
  });
}

let lastActive: string | null = null;
/** Where the tab that was active before is in the bar. */
let lastPlace = 0;

function revealActiveTab(): void {
  const active = activeTab(store.layout);
  if (active !== lastActive) tabbar.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  lastActive = active;
  lastPlace = store.layout.tabs.indexOf(active ?? '');
}

// ---- panes ----

/** What a pane says when no process runs in it. */
function notice(tabId: string): HTMLElement {
  const tab = store.tabs.get(tabId)!;
  const close = h('button', { onClick: () => void closeTab(tabId) }, t('common.close'));
  if (tab.watching) {
    const live = findSession(tab.sessionKey)?.live;
    return h(
      'div',
      { className: 'ended watching' },
      h('span', {}, t(live ? 'watch.live' : 'watch.ended')),
      h('button', { disabled: store.app.indexing, onClick: () => void resumeTab(tab) }, t(live ? 'session.liveConfirm' : 'tab.resume')),
      close,
    );
  }
  if (tab.restored) {
    const resume = h('button', { disabled: store.app.indexing, onClick: () => void resumeTab(tab) }, t('tab.resume'));
    return h('div', { className: 'paused' }, h('p', {}, tabTitle(tab)), h('div', { className: 'ended' }, resume, close));
  }
  return h(
    'div',
    { className: 'ended' },
    h('span', {}, t(tab.kind === 'login' ? 'tab.signInEnded' : 'tab.ended')),
    h('button', { onClick: () => void resumeTab(tab) }, t(tab.kind === 'login' ? 'account.signIn' : 'tab.resume')),
    close,
  );
}

/** When the account of a session has run out, the pane offers the account with the most room, or to wait. */
function limitStrip(tab: UiTab): HTMLElement | null {
  const key = tab.sessionKey;
  const account = findAccount(tab.accountId);
  const now = Date.now();
  if (tab.kind !== 'session' || tab.restored || tab.watching || !key || !account) return null;
  const planned = findSession(key)?.continuesAt ?? null;
  if (planned === null && !isLimitReached(account.limits, now)) return null;
  const other = suggestAccount(store.app.accounts, account.id, now);
  if (!other && planned === null && tab.exited) return null;
  return h(
    'div',
    { className: 'ended handoff' },
    h('span', {}, planned === null ? t('handoff.limit', { account: account.name }) : t('continue.planned', { time: clock(planned, now, store.app.settings.language) })),
    other && h('button', { onClick: () => void handoffSession(key, other.id) }, t('handoff.menu', { account: other.name })),
    !tab.exited && h('button', { title: t('continue.hint'), onClick: () => void planContinue(tab.id, planned === null) }, t(planned === null ? 'continue.wait' : 'continue.cancel')),
  );
}

const fitLater = (() => {
  let timer = 0;
  return () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      for (const id of visibleTabs(store.layout)) views.get(id)?.resize();
    }, FIT_DELAY_MS);
  };
})();
const observer = new ResizeObserver(fitLater);

function createPane(id: string): Pane {
  const head = h('header', {
    className: 'pane-head',
    onPointerdown: (event: PointerEvent) => {
      const tab = store.tabs.get(id);
      if (tab && !(event.target as HTMLElement).closest('button')) beginDrag(event, { tabId: id }, tabTitle(tab), head);
    },
    onClick: (event: MouseEvent) => {
      const action = (event.target as HTMLElement).closest<HTMLElement>('[data-action]')?.dataset.action;
      if (action === 'close') void closeTab(id);
      else if (action === 'zoom' || event.detail === 2) setLayout(toggleZoom(store.layout, id));
      else focusTerminal();
    },
    onContextmenu: (event: MouseEvent) => openMenu(event.clientX, event.clientY, tabMenu(id)),
  });
  const body = h('div', { className: 'pane-body' });
  const pane: Pane = { head, body, notice: h('div', { className: 'pane-notice' }), element: h('section', { className: 'pane', data: { tab: id } }) };
  pane.element.append(head, body, pane.notice);
  pane.element.addEventListener('pointerdown', () => focusPane(id));
  observer.observe(body);
  panes.append(pane.element);
  return pane;
}

function drawHead(id: string, head: HTMLElement): void {
  const tab = store.tabs.get(id)!;
  const session = findSession(tab.sessionKey);
  const zoomLabel = t(store.layout.zoomed === id ? 'pane.unzoom' : 'pane.zoom');
  const title = tabTitle(tab);
  const account = accountTag(tab.accountId);
  const context = contextMeter(session);
  const pulse = !tab.exited && session?.status === 'running' && pulseLine(id);
  drawParts(head, [
    part('mark', statusMark(session)),
    part('title', h('span', { className: 'title', title: session?.cwd ? `${title}\n${session.cwd}` : title }, title)),
    ...(account ? [part('account', account)] : []),
    ...(pulse ? [part('pulse', pulse)] : []),
    ...(context ? [part('context', context)] : []),
    part('zoom', h('button', { className: 'zoom-icon', data: { action: 'zoom' }, 'aria-label': zoomLabel, title: zoomLabel })),
    part('close', h('button', { data: { action: 'close' }, 'aria-label': t('tab.close'), title: t('tab.close') }, '×')),
  ]);
}

function drawPanes(): void {
  const { layout, tabs } = store;
  const arrangement = arrange(layout);
  panes.classList.toggle('many', arrangement.panes.size > 1);
  panes.classList.toggle('heads', arrangement.panes.size > 1 || layout.zoomed !== null);

  for (const [id, { element, body }] of drawn) {
    if (tabs.has(id) && layout.tabs.includes(id)) continue;
    observer.unobserve(body);
    element.remove();
    drawn.delete(id);
  }
  // Hidden terminals go first, because the visible ones may need the drawing contexts they give back.
  for (const [id, view] of views) if (!arrangement.panes.has(id)) view.detach();
  for (const id of layout.tabs) {
    const tab = tabs.get(id);
    if (!tab) continue;
    let pane = drawn.get(id);
    if (!pane) drawn.set(id, (pane = createPane(id)));
    const { element, head, body } = pane;
    const rect = arrangement.panes.get(id);
    const appears = element.hidden && rect !== undefined;
    element.hidden = !rect;
    if (!rect) continue;
    if (appears) enterPane(body, arrangement.panes.size > 1 ? 0 : layout.tabs.indexOf(id) < lastPlace ? -1 : 1);
    element.style.left = percent(rect.x);
    element.style.top = percent(rect.y);
    element.style.width = percent(rect.width);
    element.style.height = percent(rect.height);
    element.classList.toggle('focused', layout.focused === id);
    drawHead(id, head);
    const view = views.get(id);
    if (view && view.element.parentElement !== body) view.attach(body);
    if (tab.watching && tab.sessionKey) {
      let watch = watches.get(id);
      if (!watch) {
        watches.set(id, (watch = new ChatView(tab.sessionKey, 'all')));
        watch.start();
      }
      if (watch.element.parentElement !== body) body.replaceChildren(watch.element);
    }
    const messages = [limitStrip(tab), tab.exited ? notice(id) : null].filter((message) => message !== null);
    if (messages.map((message) => message.outerHTML).join('') !== pane.notice.innerHTML) pane.notice.replaceChildren(...messages);
    pane.notice.classList.toggle('full', tab.restored);
  }
  const homeAppears = placeholder.hidden && !arrangement.panes.size;
  placeholder.hidden = arrangement.panes.size > 0;
  if (homeAppears) emptyRings();
  if (!placeholder.hidden) drawHome(placeholder);
  if (homeAppears) enterCards(placeholder.querySelectorAll('.home-card, .home-columns > section'), 70);
  showHomeScene(!placeholder.hidden, placeholder);
  for (const view of views.values()) view.setFontSize(store.app.settings.fontSize);

  ({ dividers } = arrangement);
  while (lines.length < dividers.length) lines.push(createDivider(lines.length));
  for (const [index, line] of lines.entries()) {
    const divider = dividers[index];
    line.hidden = !divider;
    if (!divider) continue;
    line.className = `divider ${divider.direction}`;
    line.style.left = percent(divider.x);
    line.style.top = percent(divider.y);
    line.style.width = percent(divider.width);
    line.style.height = percent(divider.height);
  }
}

function createDivider(position: number): HTMLElement {
  const line = h('div', { role: 'separator' });
  line.addEventListener('pointerdown', (down) => {
    if (down.button !== 0) return;
    const start = dividers[position]!;
    line.setPointerCapture(down.pointerId);
    let moved = false;
    const move = (event: PointerEvent) => {
      moved ||= Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 2;
      const current = dividers.find(({ path, index }) => index === start.index && path.join() === start.path.join());
      if (!moved || !current) return;
      const box = panes.getBoundingClientRect();
      const wanted = current.direction === 'row' ? (event.clientX - box.left) / box.width - current.x : (event.clientY - box.top) / box.height - current.y;
      store.layout = moveDivider(store.layout, current, wanted / current.extent);
      drawPanes();
    };
    const stop = () => {
      line.removeEventListener('pointermove', move);
      render();
    };
    line.addEventListener('pointermove', move);
    line.addEventListener('lostpointercapture', stop, { once: true });
  });
  line.addEventListener('dblclick', () => {
    const divider = dividers[position];
    if (divider) setLayout(equalize(store.layout, divider.path));
  });
  panes.append(line);
  return line;
}

let reported = '';

function reportVisible(): void {
  const visible = visibleTabs(store.layout);
  if (visible.join() === reported) return;
  reported = visible.join();
  window.lora.setVisibleTabs(visible);
}

export function mountWorkspace(): void {
  mountHomeScene(panes);
  panes.append(placeholder);
  listenToTabs();
  onRender(() => {
    drawTabs();
    drawPanes();
    revealActiveTab();
    reportVisible();
    saveTabs();
  });
}