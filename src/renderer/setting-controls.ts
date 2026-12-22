import { comboOf, isCombo } from '../shared/shortcuts';
import type { Settings } from '../shared/types';
import { h } from './dom';
import { recordKeys, spaced } from './keys';
import { pointOf } from './motion';
import { changeSettings, store, t } from './store';
import { lookOf } from './terminal-themes';
import { allThemes, chooseTheme, previewTheme } from './theme';

type Switch = { [Name in keyof Settings]: Settings[Name] extends boolean ? Name : never }[keyof Settings];

export function settingToggle(name: Switch, label: string, hint = ''): HTMLElement {
  return h(
    'label',
    { className: 'toggle' },
    h('input', {
      type: 'checkbox',
      checked: store.app.settings[name],
      onChange: (event: Event) => void changeSettings({ [name]: (event.target as HTMLInputElement).checked }),
    }),
    h('span', {}, label, hint && h('small', {}, hint)),
  );
}

export const closeToTrayToggle = (): HTMLElement => settingToggle('closeToTray', t('settings.closeToTray'), t('settings.closeToTrayHint'));

/** A row of buttons of which one is chosen. */
export function segments<T extends string>(options: { id: T; label: string }[], current: T, choose: (id: T) => void): HTMLElement {
  const buttons = options.map(({ id, label }) =>
    h(
      'button',
      {
        type: 'button',
        'aria-pressed': String(id === current),
        onClick: () => {
          for (const [index, button] of buttons.entries()) button.setAttribute('aria-pressed', String(options[index]!.id === id));
          choose(id);
        },
      },
      label,
    ),
  );
  return h('div', { className: 'segments' }, ...buttons);
}

/** Every theme to choose from. `chosen` runs after the user has picked one. */
export function themeSwatches(chosen?: () => void): HTMLElement {
  const themes = allThemes();
  const swatches = themes.map(({ id, name }) => {
    const colors = lookOf(id, store.app.settings.ownThemes).terminal;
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
        onClick: (event: MouseEvent) => {
          chooseTheme(id, pointOf(event));
          for (const [index, swatch] of swatches.entries()) swatch.setAttribute('aria-pressed', String(themes[index]!.id === id));
          chosen?.();
        },
      },
      h('span', { className: 'swatch-preview' }, h('span', { className: 'swatch-line' }), h('span', { className: 'swatch-line short' })),
      h('span', { className: 'swatch-name' }, name),
    );
  });
  return h('div', { className: 'theme-swatches' }, ...swatches);
}

/**
 * A button that shows keys and takes new ones: click, then press them. Escape keeps the old ones, Backspace leaves
 * none. `choose` returns what to say about the new keys, if anything.
 */
export function keysButton(name: string, keys: string, status: HTMLElement, choose: (keys: string) => string | Promise<string>): HTMLElement {
  const show = (current: string) => {
    button.textContent = current ? spaced(current) : t('shortcuts.none');
    button.classList.toggle('none', !current);
  };
  const stop = () => {
    recordKeys(null);
    button.classList.remove('recording');
    button.removeEventListener('blur', cancel);
  };
  const cancel = () => {
    stop();
    show(keys);
  };
  const take = async (next: string) => {
    stop();
    status.textContent = '';
    show(next);
    status.textContent = await choose(next);
  };
  const button = h('button', {
    type: 'button',
    className: 'keys',
    'aria-label': name,
    onClick: () => {
      button.textContent = t('shortcuts.press');
      button.classList.add('recording');
      status.textContent = t('shortcuts.pressHint');
      button.addEventListener('blur', cancel);
      recordKeys((event) => {
        if (event.key === 'Escape') {
          status.textContent = '';
          return cancel();
        }
        if (event.key === 'Backspace') return void take('');
        const combo = comboOf(event);
        if (!combo) return;
        if (isCombo(combo)) void take(combo);
        else status.textContent = t('shortcuts.notPossible', { keys: combo });
      });
    },
  });
  show(keys);
  return button;
}

/** The keys that bring the window up from any program. */
export function globalKeysField(): HTMLElement {
  const status = h('small', { role: 'status' });
  const holder = h('div', { className: 'with-button' });
  const draw = () =>
    holder.replaceChildren(
      keysButton(t('settings.globalShortcut'), store.app.settings.globalShortcut, status, async (keys) => {
        const taken = !(await window.lora.setGlobalShortcut(keys));
        if (!taken) store.app.settings = { ...store.app.settings, globalShortcut: keys };
        draw();
        return taken ? t('shortcuts.taken', { keys }) : '';
      }),
    );
  draw();
  return h('div', { className: 'field' }, h('span', {}, t('settings.globalShortcut')), holder, h('small', {}, t('settings.globalShortcutHint')), status);
}
