import { languages } from '../i18n';
import type { Language } from '../shared/types';
import { accountLabel } from './account-label';
import { addAccount, newSession } from './actions';
import { modal } from './dialogs';
import { h } from './dom';
import { closeToTrayToggle, globalKeysField, settingToggle, themeSwatches } from './setting-controls';
import { changeSettings, onRender, store, t } from './store';

const INSTALL_PAGE = 'https://code.claude.com/docs/en/setup';
const STEPS = 3;

/** Three short steps for the first start. It can be opened again from the settings. */
export async function openGuide(): Promise<void> {
  if (document.querySelector('dialog.guide')) return;
  let stopWatching = () => {};
  const next = await modal<'account' | 'session'>(
    t('guide.title'),
    (close, heading) => {
      let step = 0;
      const body = h('div', { className: 'guide-body' });
      const footer = h('div', { className: 'actions' });
      const dots = h('div', { className: 'guide-dots', 'aria-hidden': 'true' });

      const look = () => {
        const choose = (id: Language) => {
          void changeSettings({ language: id });
          draw();
        };
        return [
          h('p', {}, t('guide.welcome')),
          h(
            'div',
            { className: 'field' },
            h('span', {}, t('settings.language')),
            h(
              'div',
              { className: 'segments' },
              ...languages.map(({ id, name }) => h('button', { type: 'button', 'aria-pressed': String(id === store.app.settings.language), onClick: () => choose(id) }, name)),
            ),
          ),
          h('div', { className: 'field' }, h('span', {}, t('theme.label')), themeSwatches()),
        ];
      };

      const setup = () => {
        const { accounts, claudeFound } = store.app;
        return [
          h(
            'div',
            { className: `guide-check${claudeFound ? ' ok' : ''}` },
            h('strong', {}, t(claudeFound ? 'guide.claudeFound' : 'guide.claudeMissing')),
            !claudeFound && h('p', { className: 'dim' }, t('guide.claudeHelp')),
            !claudeFound &&
              h(
                'div',
                { className: 'with-button' },
                h('button', { type: 'button', onClick: () => window.lora.openExternal(INSTALL_PAGE) }, t('guide.install')),
                h('button', { type: 'button', onClick: () => void window.lora.findClaude() }, t('guide.lookAgain')),
                h(
                  'button',
                  {
                    type: 'button',
                    onClick: async () => {
                      const picked = await window.lora.pickClaude();
                      if (picked) await changeSettings({ claudePath: picked });
                    },
                  },
                  t('common.browse'),
                ),
              ),
          ),
          h(
            'div',
            { className: `guide-check${accounts.some((account) => account.signedIn) ? ' ok' : ''}` },
            h('strong', {}, accounts.length ? t('guide.accounts', { count: accounts.length }) : t('guide.noAccounts')),
            ...accounts.map((account) => h('div', { className: 'guide-account' }, accountLabel(account), h('span', { className: 'dim' }, t(account.signedIn ? 'guide.signedIn' : 'account.notSignedIn')))),
            h('p', { className: 'dim' }, t('guide.accountsHint')),
          ),
        ];
      };

      const habits = () => [
        settingToggle('remoteControl', t('settings.remoteControl'), t('settings.remoteControlHint')),
        settingToggle('notifications', t('settings.notifications'), t('settings.notificationsHint')),
        closeToTrayToggle(),
        globalKeysField(),
      ];

      const pages = [
        { title: 'guide.title', build: look },
        { title: 'guide.setup', build: setup },
        { title: 'guide.habits', build: habits },
      ] as const;

      const go = (to: number) => () => {
        step = to;
        draw();
        body.querySelector<HTMLElement>('button, input')?.focus();
      };
      function draw(): void {
        const last = step === STEPS - 1;
        const hasAccount = store.app.accounts.some((account) => account.signedIn);
        heading.textContent = t(pages[step]!.title);
        dots.replaceChildren(...pages.map((_, index) => h('span', { className: index === step ? 'on' : '' })));
        body.replaceChildren(...pages[step]!.build());
        footer.replaceChildren(
          h('button', { type: 'button', className: 'link', onClick: () => close(null) }, t('guide.skip')),
          h('span', { className: 'spacer' }),
          ...(step ? [h('button', { type: 'button', onClick: go(step - 1) }, t('guide.back'))] : []),
          h(
            'button',
            { type: 'button', className: 'primary', onClick: last ? () => close(hasAccount ? 'session' : 'account') : go(step + 1) },
            t(!last ? 'guide.next' : hasAccount ? 'guide.startSession' : 'sidebar.addAccount'),
          ),
        );
      }
      // The second step shows what was found, which can change while it is open.
      let seen = '';
      stopWatching = onRender(() => {
        const sign = JSON.stringify([store.app.accounts, store.app.claudeFound]);
        if (step !== 1 || sign === seen || !body.isConnected) return;
        seen = sign;
        draw();
      });
      draw();
      return [dots, body, footer];
    },
    'wide guide',
  );
  stopWatching();
  await changeSettings({ welcomed: true });
  if (next === 'account') await addAccount();
  else if (next === 'session') await newSession();
}
