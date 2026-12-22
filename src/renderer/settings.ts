import { languages } from '../i18n';
import type { MessageKey } from '../i18n';
import { ACCENTS, type RailPart, type SidebarPart, defaultSettings } from '../shared/settings';
import { SHORTCUTS, SHORTCUT_IDS, type ShortcutId, keysOf } from '../shared/shortcuts';
import type { AccentId, Language, PartChoice } from '../shared/types';
import { accountLabel } from './account-label';
import { addAccount, removeAccount, renameAccount, signIn } from './actions';
import { modal, whatsNewDialog } from './dialogs';
import { h } from './dom';
import { openGuide } from './guide';
import { icon } from './icons';
import { pointOf } from './motion';
import { railNames } from './rail';
import { closeToTrayToggle, globalKeysField, keysButton, segments, settingToggle, themeSwatches } from './setting-controls';
import { changeSettings, store, t } from './store';
import { accentNames, chooseAccent } from './theme';
import { studioButtons } from './theme-studio';

const PAGES = {
  general: 'settings.general',
  look: 'settings.look',
  shortcuts: 'cmd.shortcuts',
  terminal: 'settings.terminal',
  accounts: 'settings.accounts',
  advanced: 'settings.advanced',
} as const satisfies Record<string, MessageKey>;
export type SettingsPage = keyof typeof PAGES;

const sidebarNames: Record<SidebarPart, MessageKey> = {
  accounts: 'part.accounts',
  pinned: 'sidebar.pinned',
  folders: 'home.projects',
  codeMode: 'sidebar.codeMode',
};

let last: SettingsPage = 'general';

const field = (label: string, ...children: (Node | false)[]) => h('div', { className: 'field' }, h('span', {}, label), ...children);
const heading = (key: MessageKey) => h('h3', {}, t(key));
const button = (label: string, run: () => void, className = '') => h('button', { type: 'button', className, onClick: run }, label);

/** A list that is put in order by dragging, or with Alt and the arrow keys, and whose items can be hidden. */
function partList(name: 'sidebarParts' | 'railParts', label: (id: string) => string): HTMLElement {
  const list = h('ul', { className: 'parts' });
  const save = (parts: PartChoice[]) => {
    void changeSettings({ [name]: parts });
    draw();
  };
  const move = (from: number, to: number) => {
    const parts = [...store.app.settings[name]];
    if (to < 0 || to >= parts.length || from === to) return;
    parts.splice(to, 0, ...parts.splice(from, 1));
    save(parts);
    list.querySelectorAll<HTMLElement>('.part-grip')[to]?.focus();
  };
  const grab = (down: PointerEvent, from: number) => {
    if (down.button !== 0) return;
    down.preventDefault();
    const rows = [...list.children] as HTMLElement[];
    const grip = down.currentTarget as HTMLElement;
    const boxes = rows.map((row) => row.getBoundingClientRect());
    let to = from;
    grip.setPointerCapture(down.pointerId);
    rows[from]!.classList.add('moving');
    const onMove = (event: PointerEvent) => {
      const found = boxes.findIndex((box) => event.clientY < box.bottom);
      to = found < 0 ? rows.length - 1 : found;
      for (const [index, row] of rows.entries()) row.classList.toggle('target', index === to && index !== from);
    };
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener(
      'lostpointercapture',
      () => {
        for (const row of rows) row.classList.remove('moving', 'target');
        move(from, to);
      },
      { once: true },
    );
  };
  function draw(): void {
    const parts = store.app.settings[name];
    list.replaceChildren(
      ...parts.map(({ id, visible }, index) => {
        const text = label(id);
        const fixed = id === 'folders';
        return h(
          'li',
          { className: visible ? '' : 'off' },
          h(
            'button',
            {
              type: 'button',
              className: 'part-grip',
              title: t('part.moveHint'),
              'aria-label': `${text}: ${t('part.moveHint')}`,
              onPointerdown: (event: PointerEvent) => grab(event, index),
              onKeydown: (event: KeyboardEvent) => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                event.preventDefault();
                move(index, index + (event.key === 'ArrowUp' ? -1 : 1));
              },
            },
            icon('grip', 16),
          ),
          h('span', { className: 'title' }, text),
          h(
            'button',
            {
              type: 'button',
              className: 'part-eye',
              disabled: fixed,
              'aria-pressed': String(visible),
              'aria-label': text,
              title: fixed ? t('part.always') : '',
              onClick: () => {
                save(store.app.settings[name].map((part) => (part.id === id ? { ...part, visible: !visible } : part)));
                list.querySelectorAll<HTMLElement>('.part-eye')[index]?.focus();
              },
            },
            h('span', {}, t(visible ? 'part.shown' : 'part.hidden')),
            icon(visible ? 'shown' : 'hidden', 16),
          ),
        );
      }),
    );
  }
  draw();
  return list;
}

type Reopen = (page: SettingsPage) => void;

function general(reopen: Reopen, leave: (run: () => void) => void): Node[] {
  const { settings, version } = store.app;
  const language = h(
    'select',
    {
      onChange: async () => {
        await changeSettings({ language: language.value as Language });
        reopen('general');
      },
    },
    ...languages.map(({ id, name }) => h('option', { value: id, selected: id === settings.language }, name)),
  );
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
    settingToggle('notifications', t('settings.notifications'), t('settings.notificationsHint')),
    closeToTrayToggle(),
    globalKeysField(),
    settingToggle('updateChecks', t('settings.updateChecks'), t('settings.updateChecksHint')),
    h('div', { className: 'with-button check' }, button(t('settings.checkNow'), () => void check()), checked),
    h('p', { className: 'dim' }, t('settings.about', { version })),
    h('div', { className: 'with-button' }, button(t('settings.whatsNew'), () => leave(() => void whatsNewDialog())), button(t('guide.open'), () => leave(() => void openGuide()))),
  ];
}

function look(reopen: Reopen, leave: (run: () => void) => void): Node[] {
  const { settings } = store.app;
  const accents = ACCENTS.map((id: AccentId) =>
    h('button', {
      type: 'button',
      className: 'accent',
      data: { accentChoice: id },
      title: t(accentNames[id]),
      'aria-label': t(accentNames[id]),
      'aria-pressed': String(id === settings.accent),
      onClick: (event: MouseEvent) => {
        chooseAccent(id, pointOf(event));
        for (const [index, element] of accents.entries()) element.setAttribute('aria-pressed', String(ACCENTS[index] === id));
      },
    }),
  );
  const { theme, accent, motion, homeScene, workLight, density, uiFont, sidebar, sidebarHidden, statusBar, sidebarParts, railParts } = defaultSettings;
  const effects = h('div', { hidden: settings.motion !== 'showy' }, settingToggle('homeScene', t('settings.homeScene'), t('settings.homeSceneHint')), settingToggle('workLight', t('settings.workLight'), t('settings.workLightHint')));
  // The buttons depend on which theme is chosen.
  const studio = () => studioButtons((run) => leave(() => void run().then(() => settingsDialog('look'))), () => reopen('look'));
  const holder = h('div', {}, studio());
  return [
    h(
      'div',
      { className: 'settings-columns' },
      h(
        'div',
        {},
        field(t('theme.label'), themeSwatches(() => queueMicrotask(() => holder.replaceChildren(studio()))), h('small', {}, t('theme.hint')), holder),
        field(t('accent.label'), h('div', { className: 'accents' }, ...accents)),
        field(
          t('settings.motion'),
          segments([{ id: 'showy', label: t('motion.showy') }, { id: 'calm', label: t('motion.calm') }], settings.motion, (id) => {
            void changeSettings({ motion: id });
            effects.hidden = id !== 'showy';
          }),
          h('small', {}, t('settings.motionHint')),
        ),
        effects,
        field(
          t('settings.uiFont'),
          segments([{ id: 'mono', label: t('settings.fontMono') }, { id: 'system', label: t('settings.fontSystem') }], settings.uiFont, (id) => void changeSettings({ uiFont: id })),
        ),
        field(
          t('settings.density'),
          segments(
            [{ id: 'compact', label: t('density.compact') }, { id: 'normal', label: t('density.normal') }, { id: 'roomy', label: t('density.roomy') }],
            settings.density,
            (id) => void changeSettings({ density: id }),
          ),
        ),
        field(
          t('settings.sidebar'),
          segments(
            [{ id: 'left', label: t('sidebar.left') }, { id: 'right', label: t('sidebar.right') }, { id: 'hidden', label: t('sidebar.off') }],
            settings.sidebarHidden ? 'hidden' : settings.sidebar,
            (id) => void changeSettings(id === 'hidden' ? { sidebarHidden: true } : { sidebar: id, sidebarHidden: false }),
          ),
        ),
        settingToggle('statusBar', t('settings.statusBar'), t('settings.statusBarHint')),
      ),
      h(
        'div',
        {},
        h('p', { className: 'dim' }, t('part.hint')),
        field(t('settings.sidebar'), partList('sidebarParts', (id) => t(sidebarNames[id as SidebarPart]))),
        field(t('settings.rail'), partList('railParts', (id) => t(railNames[id as RailPart].full))),
        button(t('settings.resetLook'), () => {
          void changeSettings({ theme, accent, motion, homeScene, workLight, density, uiFont, sidebar, sidebarHidden, statusBar, sidebarParts, railParts });
          reopen('look');
        }),
      ),
    ),
  ];
}

function shortcuts(reopen: Reopen): Node[] {
  const status = h('p', { className: 'shortcut-status', role: 'status' });
  const rows = h('div', { className: 'shortcut-list' });
  const choose = (id: ShortcutId) => (keys: string) => {
    const changed = { ...store.app.settings.shortcuts };
    // The same keys cannot mean two things, so the command that had them loses them.
    const before = keys ? SHORTCUT_IDS.find((other) => other !== id && keysOf(changed, other) === keys) : undefined;
    const set = (target: ShortcutId, value: string) => {
      if (value === SHORTCUTS[target].keys) delete changed[target];
      else changed[target] = value;
    };
    if (before) set(before, '');
    set(id, keys);
    void changeSettings({ shortcuts: changed });
    draw();
    rows.querySelector<HTMLElement>(`[data-shortcut="${id}"] .keys`)?.focus();
    return before ? t('shortcuts.moved', { keys, command: t(SHORTCUTS[before].label) }) : '';
  };
  function draw(): void {
    const changed = store.app.settings.shortcuts;
    rows.replaceChildren(
      ...SHORTCUT_IDS.map((id) => {
        const label = t(SHORTCUTS[id].label);
        const set = choose(id);
        return h(
          'div',
          { className: 'shortcut', data: { shortcut: id } },
          h('span', { className: 'title' }, label),
          id in changed && button(t('shortcuts.reset'), () => void (status.textContent = set(SHORTCUTS[id].keys)), 'link'),
          keysButton(label, keysOf(changed, id), status, set),
        );
      }),
    );
  }
  draw();
  return [
    h('p', { className: 'dim' }, t('shortcuts.hint')),
    status,
    rows,
    h(
      'div',
      { className: 'actions' },
      button(t('shortcuts.resetAll'), () => {
        void changeSettings({ shortcuts: {} });
        reopen('shortcuts');
      }),
    ),
  ];
}

function terminal(): Node[] {
  const { settings } = store.app;
  const fontSize = h('input', {
    type: 'number',
    min: '9',
    max: '24',
    value: String(settings.fontSize),
    onChange: () => {
      const size = Math.min(24, Math.max(9, Math.round(Number(fontSize.value)) || defaultSettings.fontSize));
      fontSize.value = String(size);
      void changeSettings({ fontSize: size });
    },
  });
  const continueMessage = h('input', {
    type: 'text',
    value: settings.continueMessage,
    placeholder: t('continue.message'),
    maxLength: 500,
    onChange: () => void changeSettings({ continueMessage: continueMessage.value.trim() }),
  });
  const claudePath = h('input', { type: 'text', value: settings.claudePath, spellcheck: false, onChange: () => void changeSettings({ claudePath: claudePath.value.trim() }) });
  const browse = async () => {
    const picked = await window.lora.pickClaude();
    if (!picked) return;
    claudePath.value = picked;
    await changeSettings({ claudePath: picked });
  };
  return [
    h('label', { className: 'field' }, h('span', {}, t('settings.fontSize')), fontSize),
    settingToggle('remoteControl', t('settings.remoteControl'), t('settings.remoteControlHint')),
    settingToggle('codeMode', t('settings.codeMode'), t('settings.codeModeHint')),
    h('label', { className: 'field' }, h('span', {}, t('settings.continueMessage')), continueMessage, h('small', {}, t('settings.continueMessageHint'))),
    field(t('settings.claudePath'), h('div', { className: 'with-button' }, claudePath, button(t('common.browse'), () => void browse())), h('small', {}, t('settings.claudePathHint'))),
  ];
}

function accounts(leave: (run: () => void) => void): Node[] {
  const status = h('span', { className: 'dim', role: 'status' });
  return [
    h(
      'div',
      { className: 'account-list' },
      ...store.app.accounts.map((account) =>
        h(
          'div',
          { className: 'account-item' },
          h('div', {}, accountLabel(account), h('small', { className: 'path', title: account.configDir }, account.configDir)),
          button(t(account.signedIn ? 'account.signInAgain' : 'account.signIn'), () => leave(() => void signIn(account.id))),
          button(t('account.rename'), () => leave(() => void renameAccount(account.id).then(() => settingsDialog('accounts')))),
          button(t('account.remove'), () => leave(() => void removeAccount(account.id).then(() => settingsDialog('accounts'))), 'danger'),
        ),
      ),
    ),
    h(
      'div',
      { className: 'with-button check' },
      button(t('sidebar.addAccount'), () => leave(() => void addAccount()), 'primary'),
      button(t('settings.rescan'), async () => {
        status.textContent = t('settings.rescanResult', { count: await window.lora.rescanAccounts() });
      }),
      status,
    ),
  ];
}

function advanced(reopen: Reopen): Node[] {
  const status = h('p', { className: 'dim', role: 'status' });
  const save = async () => {
    const result = await window.lora.exportSettings();
    if (result === 'saved') status.textContent = t('settings.exported');
    else if (result === 'failed') status.textContent = t('export.failed');
  };
  const load = async () => {
    if (!(await window.lora.importSettings())) return void (status.textContent = t('settings.notImported'));
    store.app.settings = (await window.lora.getState()).settings;
    reopen('look');
  };
  const copy = async () => {
    await navigator.clipboard.writeText(await window.lora.diagnostics());
    status.textContent = t('settings.copied');
  };
  return [
    heading('settings.move'),
    h('p', { className: 'dim' }, t('settings.moveHint')),
    h('div', { className: 'with-button' }, button(t('settings.export'), () => void save()), button(t('settings.import'), () => void load())),
    heading('settings.help'),
    h('p', { className: 'dim' }, t('settings.helpHint')),
    h('div', { className: 'with-button' }, button(t('settings.copyFacts'), () => void copy()), button(t('settings.openLogs'), () => void window.lora.openLogs())),
    status,
  ];
}

export async function settingsDialog(page: SettingsPage = last): Promise<void> {
  if (document.querySelector('dialog.settings')) return;
  const after = await modal<() => void>(
    t('settings.title'),
    (close) => {
      const content = h('div', { className: 'settings-page' });
      const nav = h('nav', { className: 'settings-nav', 'aria-label': t('settings.title') });
      const leave = (run: () => void) => close(run);
      // The names in the frame of the dialog change with the language.
      const reopen: Reopen = (next) => close(() => void settingsDialog(next));
      const show = (next: SettingsPage) => {
        last = next;
        const build = {
          general: () => general(reopen, leave),
          look: () => look(reopen, leave),
          shortcuts: () => shortcuts(reopen),
          terminal: () => terminal(),
          accounts: () => accounts(leave),
          advanced: () => advanced(reopen),
        };
        content.replaceChildren(...build[next]());
        content.scrollTop = 0;
        for (const element of nav.children) element.setAttribute('aria-current', String((element as HTMLElement).dataset.page === next));
      };
      nav.append(...(Object.keys(PAGES) as SettingsPage[]).map((id) => h('button', { type: 'button', data: { page: id }, autofocus: id === page, onClick: () => show(id) }, t(PAGES[id]))));
      show(page);
      return [
        h('button', { type: 'button', className: 'dialog-close', 'aria-label': t('common.close'), title: t('common.close'), onClick: () => close(null) }, '×'),
        h('div', { className: 'settings-body' }, nav, content),
      ];
    },
    'settings',
  );
  after?.();
}
