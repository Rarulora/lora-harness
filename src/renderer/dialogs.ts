import { languages } from '../i18n';
import notes from '../i18n/whats-new.json';
import { isLimitReached, limitsAt, suggestAccount } from '../shared/limits';
import type { MediaRef } from '../shared/media';
import { folderName } from '../shared/text';
import type { AccountView, Language, SessionView } from '../shared/types';
import { notesSince } from '../shared/whats-new';
import { accountLabel } from './account-label';
import { h } from './dom';
import { limitBars } from './limit-bars';
import { mediaDetails, mediaElement, releaseMedia } from './media-preview';
import { findAccount, preferences, sessionTitle, store, t } from './store';
import { chooseTheme, previewTheme, themeNames } from './theme';
import { terminalThemes } from './terminal-themes';
import { toast } from './toast';
import { THEMES } from '../shared/themes';

/** Shows a modal dialog. `close` resolves the promise; Escape resolves it with null. */
function modal<T>(title: string, build: (close: (value: T | null) => void) => Node[], className = ''): Promise<T | null> {
  return new Promise((resolve) => {
    const before = document.activeElement as HTMLElement | null;
    const dialog = h('dialog', { className });
    let result: T | null = null;
    const close = (value: T | null) => {
      result = value;
      dialog.close();
    };
    dialog.append(h('h2', {}, title), ...build(close));
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (before?.isConnected) before.focus();
      resolve(result);
    });
    dialog.addEventListener('pointerdown', (event) => {
      if (event.target === dialog) close(null);
    });
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[autofocus]')?.focus();
  });
}

export const isDialogOpen = (): boolean => document.querySelector('dialog[open]') !== null;

const actions = (...buttons: Node[]) => h('div', { className: 'actions' }, ...buttons);
const cancelButton = (close: (value: null) => void, focus = false) =>
  h('button', { type: 'button', autofocus: focus, onClick: () => close(null) }, t('common.cancel'));

export async function confirmDialog(title: string, body: string, confirm: string, danger = true): Promise<boolean> {
  const answer = await modal<true>(title, (close) => [
    h('p', {}, body),
    actions(
      cancelButton(close, true),
      h('button', { type: 'button', className: danger ? 'danger' : 'primary', onClick: () => close(true) }, confirm),
    ),
  ]);
  return answer === true;
}

export function promptDialog(title: string, label: string, value: string): Promise<string | null> {
  return modal<string>(title, (close) => {
    const input = h('input', { type: 'text', value, autofocus: true, maxLength: 200 });
    queueMicrotask(() => input.select());
    return [
      h(
        'form',
        {
          onSubmit: (event: Event) => {
            event.preventDefault();
            if (input.value.trim()) close(input.value.trim());
          },
        },
        h('label', { className: 'field' }, h('span', {}, label), input),
        actions(cancelButton(close), h('button', { type: 'submit', className: 'primary' }, t('common.save'))),
      ),
    ];
  });
}

/** Resolves with the account to sign in to, or null. */
export async function addAccountDialog(): Promise<string | null> {
  const choice = await modal<{ name: string } | 'existing'>(t('account.addTitle'), (close) => {
    const input = h('input', { type: 'text', autofocus: true, maxLength: 60, placeholder: t('account.namePlaceholder'), required: true });
    return [
      h('p', {}, t('account.addBody')),
      h(
        'form',
        {
          onSubmit: (event: Event) => {
            event.preventDefault();
            if (input.value.trim()) close({ name: input.value.trim() });
          },
        },
        h('label', { className: 'field' }, h('span', {}, t('account.name')), input),
        actions(
          h('button', { type: 'button', className: 'link', onClick: () => close('existing') }, t('account.addExisting')),
          h('span', { className: 'spacer' }),
          cancelButton(close),
          h('button', { type: 'submit', className: 'primary' }, t('account.addConfirm')),
        ),
      ),
    ];
  });
  if (choice === null) return null;
  if (choice !== 'existing') return (await window.lora.addAccount(choice.name)).id;
  const account = await window.lora.addExistingAccount();
  if (!account) return null;
  const state = await window.lora.getState();
  return state.accounts.find(({ id }) => id === account.id)?.signedIn ? null : account.id;
}

/** A picture or video as large as the window allows. */
export async function mediaDialog(ref: MediaRef): Promise<void> {
  const details = h('span', { className: 'media-details' }, mediaDetails(ref, 0, 0));
  const media = mediaElement(ref, true, (width, height) => (details.textContent = mediaDetails(ref, width, height)));
  const open = (how: 'app' | 'folder', label: string) =>
    ref.path && h('button', { type: 'button', onClick: () => window.lora.openMedia(ref.id, how) }, label);
  await modal<null>(
    ref.name,
    (close) => [
      media,
      h('div', { className: 'media-caption' }, h('span', { className: 'media-name', title: ref.path }, ref.path), details),
      h(
        'div',
        { className: 'actions' },
        open('folder', t('media.showInFolder')),
        open('app', t('media.openInApp')),
        h('button', { type: 'button', autofocus: true, onClick: () => close(null) }, t('common.close')),
      ),
    ],
    'media-viewer',
  );
  releaseMedia(media);
}

export interface NewSessionChoice {
  accountId: string;
  cwd: string;
}

function recentFolders(accountId: string): string[] {
  const newestFirst = [...store.app.sessions].filter((session) => session.cwd).sort((a, b) => b.lastActivity - a.lastActivity);
  const own = newestFirst.filter((session) => session.accountId === accountId);
  return [...new Set([...own, ...newestFirst].map((session) => session.cwd))].slice(0, 8);
}

export function newSessionDialog(initial: { accountId?: string | undefined; cwd?: string | undefined }): Promise<NewSessionChoice | null> {
  const accounts = store.app.accounts;
  const remembered = preferences.get('lastAccount', '');
  let accountId = (findAccount(initial.accountId ?? '') ?? findAccount(remembered) ?? accounts[0])?.id ?? '';

  return modal<NewSessionChoice>(
    t('newSession.title'),
    (close) => {
      const folder = h('input', {
        type: 'text',
        value: initial.cwd ?? recentFolders(accountId)[0] ?? '',
        placeholder: t('newSession.folderPlaceholder'),
        spellcheck: false,
        required: true,
      });
      const accountList = h('div', { className: 'choices', role: 'radiogroup', 'aria-label': t('newSession.account') });
      const advice = h('div', { className: 'advice', role: 'status' });
      const recent = h('div', { className: 'recent', role: 'group', 'aria-label': t('newSession.recent') });

      const draw = () => {
        const now = Date.now();
        accountList.replaceChildren(
          ...accounts.map((account: AccountView) =>
            h(
              'label',
              { className: 'choice' },
              h('input', {
                type: 'radio',
                name: 'account',
                value: account.id,
                checked: account.id === accountId,
                autofocus: account.id === accountId,
                onChange: () => {
                  accountId = account.id;
                  draw();
                  accountList.querySelector<HTMLInputElement>('input:checked')?.focus();
                },
              }),
              h('span', { className: 'choice-name' }, accountLabel(account)),
              account.signedIn ? limitBars(account, now, true) : h('span', { className: 'dim' }, t('account.notSignedIn')),
            ),
          ),
        );

        const current = findAccount(accountId);
        const other = suggestAccount(accounts, accountId, now);
        advice.replaceChildren();
        if (current && isLimitReached(current.limits, now)) {
          advice.append(h('p', {}, t('newSession.limitReached', { account: current.name })));
          if (other) {
            const { fiveHour, weekly } = limitsAt(other.limits, now);
            const percent = Math.floor(Math.max(fiveHour.usedPercent ?? 0, weekly.usedPercent ?? 0));
            advice.append(
              h('p', {}, t('newSession.limitSuggest', { account: other.name, percent })),
              h(
                'button',
                {
                  type: 'button',
                  onClick: () => {
                    accountId = other.id;
                    draw();
                  },
                },
                t('newSession.useSuggested', { account: other.name }),
              ),
            );
          } else {
            advice.append(h('p', {}, t('newSession.limitNoOther')));
          }
        }

        recent.replaceChildren(
          ...recentFolders(accountId).map((path) =>
            h(
              'button',
              {
                type: 'button',
                title: path,
                className: path === folder.value ? 'selected' : '',
                onClick: () => {
                  folder.value = path;
                  draw();
                },
              },
              h('span', {}, folderName(path)),
              h('span', { className: 'dim path' }, path),
            ),
          ),
        );
      };
      draw();

      return [
        h(
          'form',
          {
            onSubmit: (event: Event) => {
              event.preventDefault();
              const cwd = folder.value.trim().replace(/^"|"$/g, '');
              if (!cwd || !accountId) return;
              preferences.set('lastAccount', accountId);
              close({ accountId, cwd });
            },
          },
          h('div', { className: 'field' }, h('span', {}, t('newSession.account')), accountList),
          advice,
          h(
            'div',
            { className: 'field' },
            h('span', {}, t('newSession.folder')),
            h(
              'div',
              { className: 'with-button' },
              folder,
              h(
                'button',
                {
                  type: 'button',
                  onClick: async () => {
                    const picked = await window.lora.pickFolder();
                    if (picked) folder.value = picked;
                    draw();
                  },
                },
                t('common.browse'),
              ),
            ),
            recent,
          ),
          store.app.settings.codeMode && h('p', { className: 'dim' }, t('newSession.codeMode')),
          actions(cancelButton(close), h('button', { type: 'submit', className: 'primary' }, t('newSession.start'))),
        ),
      ];
    },
    'wide',
  );
}

export const confirmOpenLive = (session: SessionView): Promise<boolean> =>
  confirmDialog(t('session.liveTitle'), t('session.liveBody', { title: sessionTitle(session) }), t('session.liveConfirm'));

/** Lists what changed since a version, or in every version. */
export async function whatsNewDialog(since: string | null = null): Promise<void> {
  const { settings, version } = store.app;
  const date = new Intl.DateTimeFormat(settings.language, { dateStyle: 'long', timeZone: 'UTC' });
  await modal<null>(
    t('news.title'),
    (close) => [
      ...notesSince(notes, since, version).map((entry) =>
        h(
          'section',
          { className: 'news' },
          h('h3', {}, entry.version, ' ', h('time', {}, date.format(Date.parse(entry.date)))),
          h('ul', {}, ...entry[settings.language].map((text) => h('li', {}, text))),
        ),
      ),
      actions(h('button', { type: 'button', className: 'primary', autofocus: true, onClick: () => close(null) }, t('common.close'))),
    ],
    'wide',
  );
}

export async function settingsDialog(): Promise<void> {
  const { settings, version } = store.app;
  const update = window.lora.updateSettings;
  const toggle = (name: 'remoteControl' | 'notifications' | 'codeMode' | 'updateChecks', label: string, hint: string) =>
    h(
      'label',
      { className: 'toggle' },
      h('input', {
        type: 'checkbox',
        checked: settings[name],
        onChange: (event: Event) => void update({ [name]: (event.target as HTMLInputElement).checked }),
      }),
      h('span', {}, label, h('small', {}, hint)),
    );

  const reopen = await modal<'reopen' | 'news'>(t('settings.title'), (close) => {
    const language = h(
      'select',
      {
        onChange: async () => {
          await update({ language: language.value as Language });
          store.app.settings = { ...store.app.settings, language: language.value as Language };
          close('reopen');
        },
      },
      ...languages.map(({ id, name }) => h('option', { value: id, selected: id === settings.language }, name)),
    );
    const swatches = THEMES.map((id) => {
      const colors = terminalThemes[id];
      return h(
        'button',
        {
          type: 'button',
          className: 'theme-swatch',
          'aria-pressed': String(id === store.app.settings.theme),
          style: `--swatch-bg:${colors.background};--swatch-text:${colors.foreground};--swatch-accent:${colors.cursor};--swatch-warn:${colors.yellow}`,
          onPointerenter: () => previewTheme(id),
          onPointerleave: () => previewTheme(null),
          onFocus: () => previewTheme(id),
          onBlur: () => previewTheme(null),
          onClick: () => {
            chooseTheme(id);
            for (const [index, swatch] of swatches.entries()) swatch.setAttribute('aria-pressed', String(THEMES[index] === id));
          },
        },
        h('span', { className: 'swatch-preview' }, h('span', { className: 'swatch-line' }), h('span', { className: 'swatch-line short' })),
        h('span', {}, t(themeNames[id])),
      );
    });
    const fontSize = h('input', {
      type: 'number',
      min: '9',
      max: '24',
      value: String(settings.fontSize),
      onChange: () => {
        const size = Math.min(24, Math.max(9, Math.round(Number(fontSize.value)) || 14));
        fontSize.value = String(size);
        void update({ fontSize: size });
      },
    });
    const claudePath = h('input', {
      type: 'text',
      value: settings.claudePath,
      spellcheck: false,
      onChange: () => void update({ claudePath: claudePath.value.trim() }),
    });
    const checked = h('span', { className: 'dim', role: 'status' });
    const check = async () => {
      checked.textContent = t('update.checking');
      const { status, version: found, error } = await window.lora.checkForUpdates();
      const text = {
        available: () => t('update.available', { version: found ?? '' }),
        current: () => t('update.current'),
        unsupported: () => t('update.unsupported'),
        failed: () => t('error.update', { reason: error ?? '' }),
      };
      checked.textContent = status in text ? text[status as keyof typeof text]() : '';
    };
    return [
      h('label', { className: 'field' }, h('span', {}, t('settings.language')), language),
      h('div', { className: 'field' }, h('span', {}, t('theme.label')), h('div', { className: 'theme-swatches' }, ...swatches), h('small', {}, t('theme.hint'))),
      toggle('remoteControl', t('settings.remoteControl'), t('settings.remoteControlHint')),
      toggle('codeMode', t('settings.codeMode'), t('settings.codeModeHint')),
      toggle('notifications', t('settings.notifications'), t('settings.notificationsHint')),
      h('label', { className: 'field' }, h('span', {}, t('settings.fontSize')), fontSize),
      h(
        'div',
        { className: 'field' },
        h('span', {}, t('settings.claudePath')),
        h(
          'div',
          { className: 'with-button' },
          claudePath,
          h(
            'button',
            {
              type: 'button',
              onClick: async () => {
                const picked = await window.lora.pickClaude();
                if (!picked) return;
                claudePath.value = picked;
                await update({ claudePath: picked });
              },
            },
            t('common.browse'),
          ),
        ),
        h('small', {}, t('settings.claudePathHint')),
      ),
      h(
        'div',
        { className: 'field' },
        h('span', {}, t('settings.accounts')),
        h(
          'button',
          {
            type: 'button',
            className: 'fit',
            onClick: async () => toast(t('settings.rescanResult', { count: await window.lora.rescanAccounts() })),
          },
          t('settings.rescan'),
        ),
      ),
      toggle('updateChecks', t('settings.updateChecks'), t('settings.updateChecksHint')),
      h('div', { className: 'with-button check' }, h('button', { type: 'button', className: 'fit', onClick: () => void check() }, t('settings.checkNow')), checked),
      h('p', { className: 'dim' }, t('settings.about', { version })),
      actions(
        h('button', { type: 'button', className: 'link', onClick: () => close('news') }, t('settings.whatsNew')),
        h('span', { className: 'spacer' }),
        h('button', { type: 'button', className: 'primary', onClick: () => close(null) }, t('common.close'))),
    ];
  });
  if (reopen === 'news') await whatsNewDialog();
  else if (reopen) await settingsDialog();
}
