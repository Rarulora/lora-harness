import { Notification } from 'electron';
import { translate } from '../i18n';
import type { Account, Language, SessionStatus, SessionView } from '../shared/types';

// Windows drops the click handler of a notification that has been garbage collected.
const shown = new Set<Notification>();

export function showNotification(
  language: Language,
  session: SessionView,
  account: Account,
  status: SessionStatus,
  onClick: () => void,
): void {
  if (!Notification.isSupported()) return;
  const notification = new Notification({
    title: session.title || translate(language, 'session.untitled'),
    body: translate(language, status === 'waiting' ? 'notification.waiting' : 'notification.done', { account: account.name }),
  });
  const release = () => shown.delete(notification);
  notification.on('click', () => {
    release();
    onClick();
  });
  notification.on('close', release);
  shown.add(notification);
  notification.show();
}
