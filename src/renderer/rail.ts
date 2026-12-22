import type { MessageKey } from '../i18n';
import type { RailPart } from '../shared/settings';
import { waitingApprovals } from './approvals';
import { actions } from './commands';
import { type Part, drawParts, h, part } from './dom';
import { type IconName, icon } from './icons';
import { withKeys } from './keys';
import { closeOrchestra, isOrchestraOpen, orchestraWaiting } from './orchestra';
import { isPanelShown, togglePanel } from './panels';
import { onRender, store, t } from './store';
import { isTowerOpen } from './tower';

/** The short name below the icon. The tooltip has the full one. */
export const railNames: Record<RailPart, { short: MessageKey; full: MessageKey }> = {
  orchestra: { short: 'rail.orchestra', full: 'cmd.orchestra' },
  inbox: { short: 'rail.inbox', full: 'cmd.inbox' },
  tower: { short: 'rail.tower', full: 'cmd.tower' },
  changes: { short: 'rail.changes', full: 'cmd.changes' },
  dayStrip: { short: 'rail.dayStrip', full: 'cmd.dayStrip' },
  activity: { short: 'rail.activity', full: 'cmd.activity' },
  mini: { short: 'rail.mini', full: 'cmd.mini' },
};

const root = document.getElementById('rail')!;

function button(key: IconName, label: string, title: string, on: boolean, run: () => void, count = 0): Part {
  return part(
    key,
    h(
      'button',
      { className: `rail-button${on ? ' on' : ''}${key === 'inbox' ? ' inbox-button' : ''}`, title, 'aria-label': count ? `${title}: ${count}` : title, data: { focus: key }, onClick: run },
      icon(key),
      h('span', {}, label),
      count > 0 && h('span', { className: 'rail-count' }, String(count)),
    ),
  );
}

function draw(): void {
  const parts: Part[] = [
    part('brand', h('div', { className: 'rail-brand', title: 'Lora Harness' }, h('span', { className: 'prompt' }, '›_'))),
    button('sessions', t('rail.sessions'), withKeys(t('sidebar.sessions'), 'toggleSidebar'), !isOrchestraOpen() && isPanelShown('sessions'), () => (isOrchestraOpen() ? closeOrchestra() : togglePanel('sessions'))),
  ];
  for (const { id, visible } of store.app.settings.railParts) {
    if (!visible) continue;
    const name = id as RailPart;
    const on = name === 'orchestra' ? isOrchestraOpen() : !isOrchestraOpen() && (name === 'changes' ? isPanelShown('changes') : name === 'tower' && isTowerOpen());
    parts.push(button(name, t(railNames[name].short), withKeys(t(railNames[name].full), name), on, actions[name], name === 'inbox' ? waitingApprovals().length : name === 'orchestra' ? orchestraWaiting() : 0));
  }
  parts.push(part('space', h('div', { className: 'spacer' })));
  parts.push(button('settings', t('sidebar.settings'), withKeys(t('sidebar.settings'), 'settings'), false, actions.settings));
  drawParts(root, parts);
}

export const mountRail = (): void => void onRender(draw);
