import type { CardAnswer, CardOption, Orchestra, OrchestraCard } from '../shared/orchestra';
import type { Insert } from './chat-view';
import { h } from './dom';
import { accountColor, findAccount, store, t } from './store';

interface CardTools {
  /** Opens the chat of a session of the team. */
  showMember(id: string): void;
  openTerminal(key: string): void;
  changeTeam(): void;
}

/** A page of its own that can neither run scripts nor load anything. The policy of the window holds for it too. */
const pageOf = (html: string) =>
  `<!doctype html><meta charset="utf-8"><style>html{font:14px/1.45 'Segoe UI',system-ui,sans-serif;background:#fff;color:#1c2321}body{margin:0;padding:14px;overflow:hidden}*{box-sizing:border-box}</style>${html}`;

const PREVIEW_WIDTH = 400;

function preview(orchestra: Orchestra, card: OrchestraCard, option: CardOption, index: number): HTMLElement | false {
  if (option.html) {
    const frame = h('iframe', { title: option.title, tabIndex: -1, 'aria-hidden': 'true' });
    frame.setAttribute('sandbox', '');
    frame.srcdoc = pageOf(option.html);
    const box = h('span', { className: 'option-preview' }, frame);
    // Drawn at one width and made smaller, so an option looks the same in both layouts.
    new ResizeObserver(() => frame.style.setProperty('--scale', String(box.clientWidth / PREVIEW_WIDTH))).observe(box);
    return box;
  }
  if (!option.image) return false;
  const box = h('span', { className: 'option-preview' });
  void window.lora.optionPicture(orchestra.id, card.id, index).then((source) => (source ? box.append(h('img', { src: source, alt: '' })) : box.remove()));
  return box;
}

/** What the lead shows the user, as an element. */
export function cardElement(orchestra: Orchestra, card: OrchestraCard, tools: CardTools): HTMLElement {
  const open = card.answer === null;
  const more = h('input', { type: 'text', placeholder: t('orchestra.addWords'), 'aria-label': t('orchestra.addWords') });
  const answer = (value: CardAnswer) => {
    for (const button of element.querySelectorAll('button')) button.disabled = true;
    void window.lora.orchestraAnswer(orchestra.id, card.id, { ...value, ...(more.value.trim() && { text: more.value }) });
  };
  const button = (label: string, run: () => void, primary = false) => h('button', { type: 'button', className: `button${primary ? ' primary' : ''}`, onClick: run }, label);
  const words = h('form', { className: 'card-words', onSubmit: (event: Event) => (event.preventDefault(), more.value.trim() && answer({})) }, more);
  const state = (yes: string, no: string) => card.answer !== null && h('p', { className: 'card-state' }, card.answer === 'gone' ? t('orchestra.gone') : card.answer === 'yes' ? yes : no);
  const account = (name: string) => {
    const known = store.app.accounts.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
    return name && h('span', { className: 'account-tag', style: known ? `--tag:${accountColor(known.id)}` : '' }, name);
  };

  const build = (): (Node | false)[] => {
    switch (card.kind) {
      case 'plan':
        return [
          h('h3', {}, card.title || t('orchestra.plan')),
          h(
            'ol',
            { className: 'plan-jobs' },
            ...card.jobs.map((job) => h('li', {}, h('div', {}, h('strong', {}, job.title), job.detail && h('small', {}, job.detail)), h('span', { className: 'plan-who' }, job.who, account(job.account) && h('br'), account(job.account)))),
          ),
          open && h('div', { className: 'card-actions' }, button(t('orchestra.startPlan'), () => answer({ choice: 0 }), true), button(t('orchestra.changePlan'), () => answer({ choice: 1 })), button(t('orchestra.changeTeam'), tools.changeTeam)),
          open && words,
          card.answer !== '' && state(t('orchestra.planYes'), t('orchestra.planNo')),
        ];
      case 'options':
        return [
          h('h3', {}, card.question),
          card.note ? h('p', { className: 'dim' }, card.note) : false,
          h(
            'div',
            { className: 'option-grid', role: 'group', 'aria-label': card.question },
            ...card.options.map((option, index) =>
              h(
                'button',
                { type: 'button', className: 'option', disabled: !open, 'aria-pressed': String(card.answer === option.title), onClick: () => answer({ choice: index }) },
                preview(orchestra, card, option, index),
                h('span', { className: 'option-words' }, h('strong', {}, option.title), option.detail && h('small', {}, option.detail)),
              ),
            ),
          ),
          open && words,
          !open && !card.options.some((option) => option.title === card.answer) && h('p', { className: 'card-state' }, card.answer),
        ];
      case 'ask':
        return [
          h('h3', {}, card.question),
          card.note ? h('p', { className: 'dim' }, card.note) : false,
          h('div', { className: 'card-actions' }, ...card.choices.map((choice, index) => h('button', { type: 'button', className: 'button', disabled: !open, 'aria-pressed': String(card.answer === choice), onClick: () => answer({ choice: index }) }, choice))),
          open && words,
          !open && !card.choices.includes(card.answer!) && h('p', { className: 'card-state' }, card.answer),
        ];
      case 'result':
        return [h('h3', {}, card.title), h('ul', { className: 'result-items' }, ...card.items.map((item) => h('li', {}, h('strong', {}, item.title), item.detail && h('small', {}, item.detail))))];
      case 'approval': {
        const key = orchestra.members.find(({ id }) => id === card.member)?.key ?? orchestra.key;
        const terminal = button(t('orchestra.openTerminal'), () => tools.openTerminal(key), card.terminal);
        return [
          h('h3', {}, card.terminal ? t('orchestra.asksInTerminal', { name: card.name || t('orchestra.lead') }) : t('orchestra.asksToUse', { name: card.name || t('orchestra.lead') })),
          h('div', { className: 'approval-detail' }, h('span', { className: 'approval-tool' }, card.tool || '?'), card.detail && h('code', {}, card.detail)),
          open && h('div', { className: 'card-actions' }, !card.terminal && button(t('inbox.allow'), () => answer({ choice: 0 }), true), !card.terminal && button(t('inbox.deny'), () => answer({ choice: 1 })), terminal),
          state(t('orchestra.allowed'), t('orchestra.denied')),
        ];
      }
      case 'action': {
        const { action } = card;
        const values = { name: card.name, account: card.account };
        const title = action.type === 'send' ? t('orchestra.wantsSend', values) : action.type === 'start' ? t('orchestra.wantsStart', values) : t('orchestra.wantsMove', values);
        const why = card.reason === 'limit' ? t('orchestra.whyLimit', values) : card.reason === 'folder' && action.type === 'start' ? t('orchestra.whyFolder', { folder: action.folder }) : '';
        return [
          h('h3', {}, title),
          why ? h('p', { className: 'dim' }, why) : false,
          card.text ? h('blockquote', {}, card.text) : false,
          open && h('div', { className: 'card-actions' }, button(t('inbox.allow'), () => answer({ choice: 0 }), true), button(t('inbox.deny'), () => answer({ choice: 1 }))),
          state(t('orchestra.allowed'), t('orchestra.denied')),
        ];
      }
      case 'event': {
        const name = card.name || t('orchestra.lead');
        const texts = {
          done: () => t('orchestra.eventDone', { name }),
          closed: () => t('orchestra.eventClosed', { name }),
          started: () => t('orchestra.eventStarted', { name }),
          moved: () => t('orchestra.eventMoved', { name }),
          limit: () => t('orchestra.eventLimit', { name }),
          stuck: () => t('orchestra.eventStuck', { name }),
          stopped: () => t('orchestra.eventStopped'),
        };
        const key = orchestra.members.find(({ id }) => id === card.member)?.key ?? orchestra.key;
        if (card.event === 'stuck') return [h('span', {}, texts.stuck()), button(t('orchestra.openTerminal'), () => tools.openTerminal(key), true)];
        return [card.member ? h('button', { type: 'button', className: 'event-line', onClick: () => tools.showMember(card.member) }, texts[card.event]()) : h('span', { className: 'event-line' }, texts[card.event]())];
      }
    }
  };
  const element = h('div', { className: `card ${card.kind}${card.kind === 'event' ? ` ${card.event}` : ''}${open ? ' open' : ''}` });
  element.append(...build().filter((child): child is Node => Boolean(child)));
  return element;
}

export const cardInsert = (orchestra: Orchestra, card: OrchestraCard, tools: CardTools): Insert => ({
  key: `card:${card.id}`,
  at: card.at,
  // The colors of the accounts and the language are part of how it looks.
  sign: `${card.answer}${store.app.settings.language}${findAccount(orchestra.accountId)?.name ?? ''}`,
  build: () => cardElement(orchestra, card, tools),
});
