import notes from '../i18n/whats-new.json';
import { isLimitReached, limitsAt, suggestAccount } from '../shared/limits';
import type { MediaRef } from '../shared/media';
import { folderName } from '../shared/text';
import type { AccountView, SessionView } from '../shared/types';
import { notesSince } from '../shared/whats-new';
import { accountLabel } from './account-label';
import { h } from './dom';
import { recordKeys } from './keys';
import { limitBars } from './limit-bars';
import { mediaDetails, mediaElement, releaseMedia } from './media-preview';
import { findAccount, preferences, sessionTitle, store, t } from './store';

/** Shows a modal dialog. `close` resolves the promise; Escape resolves it with null. */
export function modal<T>(title: string, build: (close: (value: T | null) => void, heading: HTMLElement) => Node[], className = ''): Promise<T | null> {
  return new Promise((resolve) => {
    const before = document.activeElement as HTMLElement | null;
    const dialog = h('dialog', { className });
    let result: T | null = null;
    const close = (value: T | null) => {
      result = value;
      dialog.close();
    };
    const heading = h('h2', {}, title);
    dialog.append(heading, ...build(close, heading));
    dialog.addEventListener('close', () => {
      dialog.remove();
      recordKeys(null);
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

const actions = (...buttons: (Node | false)[]) => h('div', { className: 'actions' }, ...buttons);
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
  /** The name of a new branch that gets a folder of its own. */
  branch?: string;
}

function recentFolders(accountId: string): string[] {
  const newestFirst = [...store.app.sessions].filter((session) => session.cwd).sort((a, b) => b.lastActivity - a.lastActivity);
  const own = newestFirst.filter((session) => session.accountId === accountId);
  return [...new Set([...own, ...newestFirst].map((session) => session.project))].slice(0, 8);
}

/** A name that nobody has to think about: "lora/1222-1530". */
function branchName(): string {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, '0');
  return `lora/${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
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
        onInput: () => checkFolder(),
      });
      const chosenFolder = () => folder.value.trim().replace(/^"|"$/g, '');
      const branch = h('input', { type: 'text', id: 'branch', value: branchName(), spellcheck: false, maxLength: 120, 'aria-label': t('worktree.branch') });
      const ownFolder = h('input', { type: 'checkbox', id: 'own-folder', onChange: () => (ownFolder.checked ? worktree.append(branchRow) : branchRow.remove()) });
      const branchRow = h('label', { className: 'field' }, h('span', {}, t('worktree.branch')), branch);
      const worktree = h(
        'div',
        { className: 'worktree', hidden: true },
        h('label', { className: 'toggle' }, ownFolder, h('span', {}, t('worktree.use'), h('small', {}, t('worktree.hint')))),
      );
      let checkTimer = 0;
      /** Only a git repository can have worktrees, so nothing is offered for other folders. */
      const checkFolder = () => {
        clearTimeout(checkTimer);
        checkTimer = window.setTimeout(async () => {
          const wanted = chosenFolder();
          const found = wanted !== '' && (await window.lora.isRepository(wanted));
          if (wanted !== chosenFolder()) return;
          worktree.hidden = !found;
          if (found) return;
          ownFolder.checked = false;
          branchRow.remove();
        }, 200);
      };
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
                  checkFolder();
                },
              },
              h('span', {}, folderName(path)),
              h('span', { className: 'dim path' }, path),
            ),
          ),
        );
      };
      draw();
      checkFolder();

      return [
        h(
          'form',
          {
            onSubmit: (event: Event) => {
              event.preventDefault();
              const cwd = chosenFolder();
              if (!cwd || !accountId) return;
              preferences.set('lastAccount', accountId);
              close({ accountId, cwd, ...(ownFolder.checked && branch.value.trim() && { branch: branch.value.trim() }) });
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
                    checkFolder();
                  },
                },
                t('common.browse'),
              ),
            ),
            recent,
          ),
          worktree,
          store.app.settings.codeMode && h('p', { className: 'dim' }, t('newSession.codeMode')),
          actions(cancelButton(close), h('button', { type: 'submit', className: 'primary' }, t('newSession.start'))),
        ),
      ];
    },
    'wide',
  );
}

/** What to do with a session that runs in another program. Null when the user changed their mind. */
export const askOpenLive = (session: SessionView, canWatch = true): Promise<'open' | 'watch' | null> =>
  modal<'open' | 'watch'>(t('session.liveTitle'), (close) => [
    h('p', {}, t('session.liveBody', { title: sessionTitle(session) })),
    canWatch && h('p', {}, t('watch.hint')),
    actions(
      cancelButton(close, !canWatch),
      h('button', { type: 'button', className: 'danger', onClick: () => close('open') }, t('session.liveConfirm')),
      canWatch && h('button', { type: 'button', className: 'primary', autofocus: true, onClick: () => close('watch') }, t('watch.here')),
    ),
  ].filter((node) => node !== false));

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
