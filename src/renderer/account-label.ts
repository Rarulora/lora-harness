import type { AccountView } from '../shared/types';
import { h } from './dom';
import { accountColor, findAccount } from './store';

/** "name - address", with the address in a weaker color. */
export function accountLabel({ name, email }: AccountView): HTMLElement {
  const label = email ? `${name} - ${email}` : name;
  return h('span', { className: 'account-label', title: label }, name, email && h('span', { className: 'email' }, ` - ${email}`));
}

/** The small colored name that shows which account a session belongs to. */
export function accountTag(accountId: string): HTMLElement | false {
  const account = findAccount(accountId);
  return account !== undefined && h('span', { className: 'account-tag', style: `--tag:${accountColor(accountId)}` }, account.name);
}
