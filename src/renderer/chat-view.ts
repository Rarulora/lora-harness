import type { ChatItem, OrchestraProblem } from '../shared/orchestra';
import { type Part, drawParts, h } from './dom';
import { clock } from './format';
import { markdown } from './markdown';
import { modal } from './dialogs';
import { store, t } from './store';
import { toast } from './toast';

const POLL_MS = 700;
/** This near to the end the chat follows new messages. */
const NEAR = 120;
const LONG_ANSWER = 1_800;

/** Something between the messages, such as a card, that has its place in time. */
export interface Insert extends Part {
  at: number;
}

function enlarge(source: string): void {
  void modal<null>(t('chat.picture'), (close) => [h('img', { src: source, alt: '', onClick: () => close(null) })], 'chat-picture-view');
}

/** The pictures of a message. Each is fetched when it comes into view, because one can be megabytes. */
function pictures(key: string, item: ChatItem, seen: IntersectionObserver): HTMLElement {
  return h(
    'div',
    { className: 'chat-pictures' },
    ...Array.from({ length: item.images }, (_, index) => {
      const button = h('button', { type: 'button', className: 'chat-picture', 'aria-label': t('chat.picture'), data: { key, item: item.id, index } });
      seen.observe(button);
      return button;
    }),
  );
}

async function loadPicture(button: HTMLElement): Promise<void> {
  const { key = '', item = '', index } = button.dataset;
  const source = await window.lora.chatPicture(key, item, Number(index));
  if (!source) return button.remove();
  button.append(h('img', { src: source, alt: '' }));
  button.addEventListener('click', () => enlarge(source));
}

/** A conversation as messages instead of a terminal. */
export class ChatView {
  readonly element = h('div', { className: 'chat-feed', tabIndex: 0 });
  private readonly list = h('div', { className: 'chat-list' });
  private readonly older = h('button', { type: 'button', className: 'chat-older', hidden: true, onClick: () => void this.loadOlder() });
  private items: ChatItem[] = [];
  private version = '';
  private more = false;
  private inserts: Insert[] = [];
  private tail: Part[] = [];
  private timer = 0;
  private busy = false;
  private readonly open = new Set<string>();
  /** The user is at the end, so the chat stays there while it grows. */
  private following = true;
  private readonly grown = new ResizeObserver(() => this.following && this.toEnd());
  /** Words that were sent and are not in the transcript yet. */
  private sent: { text: string; at: number }[] = [];
  private readonly seen = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      this.seen.unobserve(target);
      void loadPicture(target as HTMLElement);
    }
  });

  constructor(
    private key: string,
    private readonly tools: 'all' | 'none',
  ) {
    this.element.append(this.older, this.list);
    this.element.addEventListener('scroll', () => {
      const { scrollHeight, scrollTop, clientHeight } = this.element;
      if (clientHeight) this.following = scrollHeight - scrollTop - clientHeight < NEAR;
    });
    this.grown.observe(this.list);
  }

  start(): void {
    this.stop();
    void this.poll();
    this.timer = window.setInterval(() => void this.poll(), POLL_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  dispose(): void {
    this.stop();
    this.seen.disconnect();
    this.grown.disconnect();
  }

  /** A session gets a new key when it moves to another account. */
  setKey(key: string): void {
    if (key === this.key) return;
    this.key = key;
    this.items = [];
    this.version = '';
    void this.poll();
  }

  setInserts(inserts: Insert[], tail: Part[] = []): void {
    this.inserts = inserts;
    this.tail = tail;
    this.draw();
  }

  /** Shows the words of the user at once. */
  addSent(text: string): () => void {
    const entry = { text, at: Date.now() };
    this.sent.push(entry);
    this.draw(true);
    return () => {
      this.sent = this.sent.filter((other) => other !== entry);
      this.draw();
    };
  }

  /** The last thing Claude said. */
  get lastWords(): ChatItem | undefined {
    return this.items.findLast((item) => item.from === 'claude');
  }

  toEnd(): void {
    this.following = true;
    this.element.scrollTop = this.element.scrollHeight;
  }

  onChange: () => void = () => undefined;

  private async poll(back = false): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const { key } = this;
    try {
      const page = await window.lora.getChat(key, back);
      if (key !== this.key || page.version === this.version) return;
      this.items = page.items;
      this.version = page.version;
      this.more = page.more;
      const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
      this.sent = this.sent.filter(({ text, at }) => !this.items.some((item) => item.from === 'user' && item.at > at - 5_000 && plain(item.text).includes(plain(text))));
      this.draw();
      this.onChange();
    } finally {
      this.busy = false;
    }
  }

  private async loadOlder(): Promise<void> {
    const { element } = this;
    const fromEnd = element.scrollHeight - element.scrollTop;
    this.following = false;
    await this.poll(true);
    element.scrollTop = element.scrollHeight - fromEnd;
  }

  private message(item: ChatItem): Part {
    const long = item.text.length > LONG_ANSWER && item.from === 'user' && !this.open.has(item.id);
    return {
      key: item.id,
      sign: `${item.text.length}${long}`,
      build: () =>
        h(
          'div',
          { className: `chat-message ${item.from}`, title: item.at ? clock(item.at, Date.now(), store.app.settings.language) : '' },
          item.images > 0 && pictures(this.key, item, this.seen),
          item.text && (item.from === 'claude' ? markdown(item.text) : h('div', { className: 'chat-words' }, long ? `${item.text.slice(0, LONG_ANSWER)}…` : item.text)),
          long && h('button', { type: 'button', className: 'link', onClick: () => (this.open.add(item.id), this.draw()) }, t('chat.showAll')),
        ),
    };
  }

  /** The steps between two answers, in one line that opens. */
  private steps(items: ChatItem[]): Part {
    const id = items[0]!.id;
    const used = items.filter((item) => item.tool);
    const shots = items.filter((item) => item.images);
    const open = this.open.has(id);
    const last = used.at(-1);
    return {
      key: `steps:${id}`,
      sign: `${items.length}${open}${store.app.settings.language}`,
      build: () =>
        h(
          'div',
          { className: 'chat-steps' },
          used.length > 0 &&
            h(
              'button',
              {
                type: 'button',
                'aria-expanded': String(open),
                onClick: () => {
                  if (!this.open.delete(id)) this.open.add(id);
                  this.draw();
                },
              },
              h('span', { className: 'chevron' }, open ? '▾' : '▸'),
              h('span', {}, t('chat.steps', { count: used.length })),
              !open && last && h('span', { className: 'chat-step-last' }, `${last.tool} ${last.text}`),
            ),
          open && h('ol', {}, ...used.map((item) => h('li', { title: item.text }, h('strong', {}, item.tool), ' ', item.text))),
          ...shots.map((item) => pictures(this.key, item, this.seen)),
        ),
    };
  }

  private draw(follow = false): void {
    const stay = follow || this.following;
    const placed: Insert[] = [];
    let group: ChatItem[] = [];
    const close = () => {
      if (group.length) placed.push({ ...this.steps(group), at: group[0]!.at });
      group = [];
    };
    const cards = [...this.inserts];
    for (const item of this.items) {
      while (cards.length && cards[0]!.at < item.at) {
        close();
        placed.push(cards.shift()!);
      }
      if (item.from === 'tool') {
        if (this.tools === 'all') group.push(item);
        continue;
      }
      close();
      placed.push({ ...this.message(item), at: item.at });
    }
    close();
    const parts: Part[] = [...placed, ...cards];
    for (const { text, at } of this.sent) parts.push({ key: `sent:${at}`, sign: '', build: () => h('div', { className: 'chat-message user sending', title: t('chat.sending') }, h('div', { className: 'chat-words' }, text)) });
    drawParts(this.list, [...parts, ...this.tail]);
    this.older.hidden = !this.more;
    this.older.textContent = t('chat.older');
    if (stay) this.toEnd();
  }
}

const problems: Record<OrchestraProblem, () => string> = {
  'not-open': () => t('chat.notOpen'),
  busy: () => t('chat.waiting'),
  waiting: () => t('chat.waiting'),
  'not-delivered': () => t('chat.notDelivered'),
  missing: () => t('error.session-missing'),
};

/** Where the user writes. Files dropped or pasted into it are passed on by their path, which Claude Code opens itself. */
export function composer(placeholder: string, send: (text: string) => Promise<OrchestraProblem | null>, sending: (text: string) => () => void = () => () => undefined): HTMLFormElement {
  const files: string[] = [];
  const attached = h('div', { className: 'composer-files', hidden: true });
  const drawFiles = () => {
    attached.hidden = !files.length;
    attached.replaceChildren(
      ...files.map((path, index) =>
        h('button', { type: 'button', title: path, 'aria-label': t('chat.removeFile'), onClick: () => (files.splice(index, 1), drawFiles()) }, path.split(/[\\/]/).at(-1), ' ×'),
      ),
    );
  };
  const addFiles = (list: FileList | undefined): boolean => {
    const paths = [...(list ?? [])].map((file) => window.lora.pathForFile(file)).filter(Boolean);
    files.push(...paths);
    drawFiles();
    return paths.length > 0;
  };
  const grow = () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(220, input.scrollHeight)}px`;
  };
  const submit = async () => {
    const words = [...files.map((path) => (/\s/.test(path) ? `"${path}"` : path)), input.value.trim()].filter(Boolean).join('\n');
    if (!words) return;
    const before = { text: input.value, files: [...files] };
    input.value = '';
    files.length = 0;
    drawFiles();
    grow();
    const undo = sending(words);
    const problem = await send(words);
    if (!problem) return;
    undo();
    toast(problems[problem]());
    // Nothing the user has written gets lost.
    if (input.value || files.length) return;
    input.value = before.text;
    files.push(...before.files);
    drawFiles();
    grow();
  };
  const input = h('textarea', {
    rows: 1,
    placeholder,
    'aria-label': placeholder,
    onInput: grow,
    onKeydown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      void submit();
    },
    onPaste: (event: ClipboardEvent) => {
      if (addFiles(event.clipboardData?.files)) event.preventDefault();
    },
  });
  return h(
    'form',
    {
      className: 'composer',
      onSubmit: (event: Event) => {
        event.preventDefault();
        void submit();
      },
      onDragover: (event: DragEvent) => event.preventDefault(),
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        addFiles(event.dataTransfer?.files);
      },
    },
    attached,
    h('div', { className: 'composer-box' }, input, h('button', { type: 'submit', className: 'button primary' }, t('chat.send'))),
  );
}
