import { MAX_THEME_NAME, THEME_RANGES, type ThemeRange, buildTheme } from '../shared/themes';
import type { MessageKey } from '../i18n';
import type { OwnTheme } from '../shared/types';
import { confirmDialog, modal } from './dialogs';
import { h } from './dom';
import { pointOf } from './motion';
import { segments } from './setting-controls';
import { store, t } from './store';
import { chooseTheme, forgetTheme, keepTheme, previewDraft } from './theme';

const labels: Record<ThemeRange, MessageKey> = {
  depth: 'studio.depth',
  hue: 'studio.hue',
  tint: 'studio.tint',
  accentHue: 'studio.accentHue',
  accentTint: 'studio.accentTint',
  contrast: 'studio.contrast',
};
const RANGES = Object.keys(labels) as ThemeRange[];
const STOPS = 12;

const newId = (): OwnTheme['id'] => `own-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
const upTo = (max: number) => Math.round(Math.random() * max);

const fresh = (): OwnTheme => ({ id: newId(), name: '', tone: 'dark', depth: 34, hue: 285, tint: 45, accentHue: 330, accentTint: 60, contrast: 55 });

/** Any color goes with a ground of the same or the opposite color, so chance rarely makes something ugly. */
function byChance(theme: OwnTheme): OwnTheme {
  const hue = upTo(360);
  const apart = [0, 35, 150, 180, 210][upTo(4)]!;
  return { ...theme, depth: 15 + upTo(45), hue, tint: 15 + upTo(65), accentHue: (hue + apart) % 360, accentTint: 40 + upTo(55), contrast: 40 + upTo(40) };
}

/** What one slider would do to the theme, as the color of its track. */
function trackOf(theme: OwnTheme, range: ThemeRange): string {
  const shows = { depth: 'ground', hue: 'track-strong', tint: 'track-strong', accentHue: 'accent', accentTint: 'accent', contrast: 'text' } as const;
  const stops = Array.from({ length: STOPS + 1 }, (_, index) => {
    const changed = { ...theme, [range]: (THEME_RANGES[range] * index) / STOPS };
    // A ground with hardly any color in it would not show which color is meant.
    if (range === 'hue') changed.tint = 100;
    return buildTheme(changed).vars[shows[range]];
  });
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

/** A small piece of a conversation in the colors of the theme. */
function sample(): HTMLElement {
  const line = (color: string, text: string) => h('div', { className: `studio-${color}` }, text);
  return h(
    'div',
    { className: 'studio-sample', 'aria-hidden': 'true' },
    h('div', { className: 'studio-tab' }, 'shop-api'),
    line('muted', '> npm test'),
    line('text', '● Update(total.ts)'),
    line('red', '- const total = price;'),
    line('green', '+ const total = price - discount;'),
    line('yellow', '? 1. Yes  2. No'),
    line('blue', '✻ src/cart/total.ts'),
    h('span', { className: 'studio-button' }, `+ ${t('sidebar.newSession')}`),
  );
}

/** Makes an own theme, or changes `theme`. The whole window shows it while the sliders move. Returns when it is closed. */
export async function openThemeStudio(theme?: OwnTheme): Promise<void> {
  let draft: OwnTheme = theme ? { ...theme } : fresh();
  const saved = await modal<{ at: { x: number; y: number } } | 'deleted'>(
    t(theme ? 'studio.edit' : 'studio.create'),
    (close) => {
      const name = h('input', { type: 'text', value: draft.name, maxLength: MAX_THEME_NAME, placeholder: t('studio.namePlaceholder'), autofocus: true });
      const problem = h('small', { role: 'alert' });
      const inputs = new Map<ThemeRange, HTMLInputElement>();
      const tones = h('div');
      let waiting = 0;

      // A slider moves more often than the screen can be drawn.
      const show = () => {
        waiting ||= requestAnimationFrame(() => {
          waiting = 0;
          previewDraft(draft);
          for (const [range, input] of inputs) input.style.setProperty('--track-colors', trackOf(draft, range));
        });
      };
      const fill = () => {
        for (const [range, input] of inputs) input.value = String(draft[range]);
        tones.replaceChildren(
          segments([{ id: 'dark', label: t('studio.dark') }, { id: 'light', label: t('studio.light') }], draft.tone, (tone) => {
            draft = { ...draft, tone };
            show();
          }),
        );
        show();
      };
      const slider = (range: ThemeRange) => {
        const input = h('input', {
          type: 'range',
          min: '0',
          max: String(THEME_RANGES[range]),
          value: String(draft[range]),
          onInput: () => {
            draft = { ...draft, [range]: Number(input.value) };
            show();
          },
        });
        inputs.set(range, input);
        return h('label', { className: 'studio-slider' }, h('span', {}, t(labels[range])), input);
      };
      const save = (event: Event) => {
        event.preventDefault();
        const words = name.value.trim();
        if (!words) {
          problem.textContent = t('studio.nameMissing');
          return name.focus();
        }
        draft = { ...draft, name: words };
        const button = (event as SubmitEvent).submitter?.getBoundingClientRect();
        close({ at: button ? { x: button.left + button.width / 2, y: button.top + button.height / 2 } : { x: innerWidth / 2, y: innerHeight / 2 } });
      };
      const form = h(
        'form',
        { className: 'studio', onSubmit: save },
        h(
          'div',
          {},
          h('label', { className: 'field' }, h('span', {}, t('studio.name')), name, problem),
          h('div', { className: 'field' }, h('span', {}, t('studio.tone')), tones),
          ...RANGES.map(slider),
        ),
        h('div', {}, sample(), h('p', { className: 'dim' }, t('studio.hint'))),
        h(
          'div',
          { className: 'actions' },
          theme &&
            h(
              'button',
              {
                type: 'button',
                className: 'danger',
                onClick: async () => {
                  if (await confirmDialog(t('studio.deleteTitle'), t('studio.deleteBody', { name: theme.name }), t('studio.delete'))) close('deleted');
                },
              },
              t('studio.delete'),
            ),
          h(
            'button',
            {
              type: 'button',
              onClick: () => {
                draft = byChance(draft);
                fill();
              },
            },
            t('studio.chance'),
          ),
          h('span', { className: 'spacer' }),
          h('button', { type: 'button', onClick: () => close(null) }, t('common.cancel')),
          h('button', { type: 'submit', className: 'primary' }, t('common.save')),
        ),
      );
      fill();
      return [form];
    },
    'theme-studio',
  );
  previewDraft(null);
  if (saved === 'deleted') await forgetTheme(draft.id);
  else if (saved) {
    keepTheme(draft);
    chooseTheme(draft.id, saved.at);
  }
}

/** Below the themes: make one, change the chosen one, and pass them on as files. */
export function studioButtons(leave: (run: () => Promise<void>) => void, reopen: () => void): HTMLElement {
  const { theme, ownThemes } = store.app.settings;
  const own = ownThemes.find(({ id }) => id === theme);
  const status = h('small', { role: 'status' });
  const button = (label: MessageKey, run: (event: MouseEvent) => void) => h('button', { type: 'button', onClick: run }, t(label));
  return h(
    'div',
    { className: 'studio-buttons' },
    h(
      'div',
      { className: 'with-button' },
      button('studio.new', () => leave(() => openThemeStudio())),
      own && button('studio.change', () => leave(() => openThemeStudio(own))),
      own &&
        button('studio.export', async () => {
          const result = await window.lora.exportTheme(own.id);
          status.textContent = result === 'saved' ? t('studio.exported') : result === 'failed' ? t('export.failed') : '';
        }),
      button('studio.import', async (event) => {
        const at = pointOf(event);
        const added = await window.lora.importTheme();
        if (added === 'cancelled') return;
        if (!added) return void (status.textContent = t('studio.notImported'));
        store.app.settings = (await window.lora.getState()).settings;
        chooseTheme(added.id, at);
        reopen();
      }),
    ),
    status,
  );
}
