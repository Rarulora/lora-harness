import { closeTab, focusTerminal, newSession, resumeTab, showTab, views } from './actions';
import { h } from './dom';
import { activeTab, toggleSplit, visibleTabs } from './layout';
import { statusMark } from './status';
import { findAccount, findSession, onRender, preferences, render, store, t, tabTitle } from './store';

const tabbar = document.getElementById('tabbar')!;
const panes = document.getElementById('panes')!;

/** Two fixed panes. Terminals move between them, so nothing is drawn again when the layout changes. */
const pane = (index: 0 | 1) => {
  const body = h('div', { className: 'pane-body' });
  const notice = h('div', { className: 'pane-notice' });
  const element = h('div', { className: 'pane', onPointerdown: () => focusPane(index) }, body, notice);
  return { element, body, notice, shown: null as string | null };
};
const both = [pane(0), pane(1)] as const;
const divider = h('div', { className: 'divider' });

function focusPane(index: 0 | 1): void {
  if (!store.layout.split || store.layout.focused === index) return;
  store.layout = { ...store.layout, focused: index };
  render();
}

export function switchSplit(): void {
  store.layout = toggleSplit(store.layout);
  focusTerminal();
}

function drawTabs(): void {
  const { layout, tabs } = store;
  const visible = visibleTabs(layout);
  const strip = h('div', { className: 'tabs', role: 'tablist' });
  for (const id of layout.tabs) {
    const tab = tabs.get(id);
    if (!tab) continue;
    const title = tabTitle(tab);
    const account = findAccount(tab.accountId)?.name ?? '';
    strip.append(
      h(
        'div',
        {
          className: `tab${id === activeTab(layout) ? ' active' : ''}${visible.includes(id) ? ' visible' : ''}`,
          title: `${title}\n${account}`,
          onAuxclick: (event: MouseEvent) => event.button === 1 && void closeTab(id),
        },
        h(
          'button',
          { className: 'tab-open', role: 'tab', 'aria-selected': String(id === activeTab(layout)), onClick: () => showTab(id) },
          statusMark(findSession(tab.sessionKey)),
          h('span', { className: 'title' }, title),
          h('span', { className: 'tab-account' }, account),
        ),
        h('button', { className: 'tab-close', 'aria-label': t('tab.close'), title: t('tab.close'), onClick: () => void closeTab(id) }, '×'),
      ),
    );
  }
  const splitLabel = t(layout.split ? 'tab.unsplit' : 'tab.split');
  const scroll = tabbar.querySelector('.tabs')?.scrollLeft ?? 0;
  tabbar.replaceChildren(
    strip,
    h('button', { className: 'bar-button', 'aria-label': t('tab.new'), title: t('tab.new'), onClick: () => void newSession() }, '+'),
    h('span', { className: 'drag' }),
    layout.tabs.length > 1 &&
      h('button', {
        className: `bar-button split-icon${layout.split ? ' on' : ''}`,
        'aria-label': splitLabel,
        'aria-pressed': String(layout.split),
        title: splitLabel,
        onClick: switchSplit,
      }) || '',
  );
  strip.scrollLeft = scroll;
}

let lastActive: string | null = null;

function revealActiveTab(): void {
  const active = activeTab(store.layout);
  if (active !== lastActive) tabbar.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  lastActive = active;
}

const shortcut = (keys: string, label: string) => h('li', {}, h('kbd', {}, keys), h('span', {}, label));

function welcome(): HTMLElement {
  return h(
    'div',
    { className: 'welcome' },
    h('h1', {}, t('welcome.title')),
    h('p', {}, t(store.app.claudeFound ? 'welcome.body' : 'error.claude-not-found')),
    h(
      'ul',
      {},
      shortcut('Ctrl T', t('welcome.newSession')),
      shortcut('Ctrl K', t('welcome.quickSwitch')),
      shortcut('Ctrl Tab', t('welcome.nextTab')),
      shortcut('Ctrl \\', t('welcome.split')),
    ),
  );
}

function ended(tabId: string): HTMLElement {
  const tab = store.tabs.get(tabId)!;
  return h(
    'div',
    { className: 'ended' },
    h('span', {}, t(tab.kind === 'login' ? 'tab.signInEnded' : 'tab.ended')),
    h('button', { onClick: () => void resumeTab(tab) }, t(tab.kind === 'login' ? 'account.signIn' : 'tab.resume')),
    h('button', { onClick: () => void closeTab(tabId) }, t('common.close')),
  );
}

function drawPanes(): void {
  const { layout, tabs } = store;
  panes.classList.toggle('split', layout.split);
  const wanted = [layout.panes[0], layout.split ? layout.panes[1] : null];

  for (const [index, { body }] of both.entries()) {
    for (const [id, view] of views) if (view.element.parentElement === body && wanted[index] !== id) view.detach();
  }
  for (const [index, entry] of both.entries()) {
    const id = wanted[index] ?? null;
    entry.element.hidden = index === 1 && !layout.split;
    entry.element.classList.toggle('focused', layout.focused === index);
    const view = id ? views.get(id) : undefined;
    if (view && view.element.parentElement !== entry.body) view.attach(entry.body);
    const tab = id ? tabs.get(id) : undefined;
    entry.notice.replaceChildren(
      ...(!tab ? [layout.tabs.length ? h('p', { className: 'empty' }, t('pane.empty')) : welcome()] : tab.exited ? [ended(tab.id)] : []),
    );
    entry.notice.classList.toggle('full', !tab);
  }
  divider.hidden = !layout.split;
  for (const view of views.values()) view.setFontSize(store.app.settings.fontSize);
}

let reported = '';

function reportVisible(): void {
  const visible = visibleTabs(store.layout);
  if (visible.join() === reported) return;
  reported = visible.join();
  window.lora.setVisibleTabs(visible);
}

export function mountWorkspace(): void {
  panes.append(both[0].element, divider, both[1].element);

  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      for (const id of visibleTabs(store.layout)) views.get(id)?.resize();
    });
  });
  for (const { body } of both) observer.observe(body);

  const setRatio = (ratio: number) => panes.style.setProperty('--ratio', String(Math.min(0.8, Math.max(0.2, ratio))));
  setRatio(preferences.get('splitRatio', 0.5));
  divider.addEventListener('pointerdown', (event) => {
    divider.setPointerCapture(event.pointerId);
    const ratioAt = (x: number) => (x - panes.getBoundingClientRect().left) / panes.clientWidth;
    const move = (moved: PointerEvent) => setRatio(ratioAt(moved.clientX));
    divider.addEventListener('pointermove', move);
    divider.addEventListener(
      'pointerup',
      (up) => {
        divider.removeEventListener('pointermove', move);
        preferences.set('splitRatio', ratioAt(up.clientX));
      },
      { once: true },
    );
  });

  onRender(() => {
    drawTabs();
    drawPanes();
    revealActiveTab();
    reportVisible();
  });
}
