import type { SessionView } from '../shared/types';
import { h } from './dom';
import { t } from './store';

/** The mark in front of a session: a spinner, a question mark, or a check that is bright until it has been seen. */
export function statusMark(session: SessionView | undefined): HTMLElement {
  const status = session?.status ?? 'done';
  const label = session?.unread ? `${t(`session.${status}`)}. ${t('session.unread')}` : t(`session.${status}`);
  return h('span', {
    className: `mark ${status}${session?.unread ? ' unread' : ''}${session?.live ? ' live' : ''}`,
    role: 'img',
    'aria-label': label,
    title: label,
  });
}
