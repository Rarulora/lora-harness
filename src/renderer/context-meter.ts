import type { SessionView } from '../shared/types';
import { h } from './dom';
import { percentText, tokenCount } from './format';
import { store, t } from './store';

const level = (percent: number) => (percent >= 90 ? 'full' : percent >= 75 ? 'high' : 'ok');

/** How full the context window of a running session is. Empty until Claude Code reports it. */
export function contextMeter(session: SessionView | undefined): HTMLElement | false {
  if (!session?.tabId) return false;
  const { language } = store.app.settings;
  const { context } = session;
  const percent = context && Math.floor(context.usedPercent);
  const value = percent === null ? '' : percentText(percent, language);
  const tokens = context ? tokenCount(context.tokens, language) : '';
  const details = !context
    ? t('context.unknown')
    : [
        t('context.used', { percent: value, tokens }),
        context.windowSize !== null && t('context.window', { tokens: tokenCount(context.windowSize, language) }),
      ]
        .filter(Boolean)
        .join('\n');
  return h(
    'span',
    {
      className: `context ${percent === null ? 'unknown' : level(percent)}`,
      role: 'meter',
      'aria-label': t('context.label'),
      'aria-valuemin': 0,
      'aria-valuemax': 100,
      'aria-valuenow': percent ?? undefined,
      'aria-valuetext': details,
      title: details,
    },
    h('span', { className: 'context-track' }, h('span', { className: 'context-fill', style: `width:${percent ?? 0}%` })),
    h('span', { className: 'context-tokens' }, tokens),
    h('span', { className: 'context-value' }, value),
  );
}
