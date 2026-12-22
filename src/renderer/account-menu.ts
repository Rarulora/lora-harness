import type { AccountView } from '../shared/types';
import { accountLabel } from './account-label';
import { newSession, removeAccount, renameAccount, signIn } from './actions';
import { h } from './dom';
import { limitBars } from './limit-bars';
import { type MenuItem, openMenu } from './menu';
import { showPanel } from './panels';
import { render, store, t } from './store';

/** Lists only the sessions of this account. A second time lists all of them again. */
export function filterAccount(id: string): void {
  store.onlyAccount = store.onlyAccount === id ? null : id;
  render();
}

export function accountMenu(account: AccountView): (MenuItem | null)[] {
  const only = store.onlyAccount === account.id;
  return [
    { label: t('account.newSession'), disabled: !account.signedIn, run: () => void newSession({ accountId: account.id }) },
    {
      label: t(only ? 'account.all' : 'account.only'),
      run: () => {
        filterAccount(account.id);
        showPanel('sessions');
      },
    },
    { label: t('account.refresh'), disabled: !account.signedIn, run: () => void window.lora.refreshLimits(account.id) },
    null,
    { label: t(account.signedIn ? 'account.signInAgain' : 'account.signIn'), run: () => void signIn(account.id) },
    { label: t('account.rename'), run: () => void renameAccount(account.id) },
    null,
    { label: t('account.remove'), danger: true, run: () => void removeAccount(account.id) },
  ];
}

/** The menu with both limits of the account above it, for the places that only show one number. */
export function openAccountCard(anchor: HTMLElement, account: AccountView): void {
  const { left, top } = anchor.getBoundingClientRect();
  const head = h('div', { className: 'menu-account' }, accountLabel(account), account.signedIn ? limitBars(account, Date.now()) : h('span', { className: 'dim' }, t('account.notSignedIn')));
  openMenu(left, top - 6, accountMenu(account), { head, above: true });
}
