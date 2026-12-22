import { suggestAccount } from '../shared/limits';
import type { Autonomy, Glance, Orchestra, OrchestraMember } from '../shared/orchestra';
import { folderName } from '../shared/text';
import type { SessionView } from '../shared/types';
import { accountTag } from './account-label';
import { onTerminal, openSession } from './actions';
import { ChatView, composer } from './chat-view';
import { confirmDialog, isDialogOpen } from './dialogs';
import { type Part, drawParts, h, part } from './dom';
import { ago, clock } from './format';
import { enterPane } from './motion';
import { cardInsert } from './orchestra-cards';
import { statusMark } from './status';
import { findSession, inMode, onRender, preferences, render, sessionTitle, store, t } from './store';
import { toast } from './toast';

type Layout = 'chat' | 'stage';
type Drawer = { kind: 'member'; id: string } | { kind: 'team' | 'rules' | 'log' } | null;

const GLANCE_MS = 1_500;
const PICK_LIMIT = 60;

let list: Orchestra[] = [];
let open = false;
let currentId = preferences.get<string | null>('orchestra', null);
let layout = preferences.get<Layout>('orchestraLayout', 'chat');
let drawer: Drawer = null;
let glances = new Map<string, Glance>();
let glanceTimer = 0;
let chat: ChatView | null = null;
let chatOf = '';
let memberChat: ChatView | null = null;

const head = h('header', { className: 'orchestra-head' });
const main = h('div', { className: 'orchestra-main' });
const team = h('aside', { className: 'orchestra-team' });
const stage = h('div', { className: 'orchestra-stage' });
const footer = h('div', { className: 'orchestra-write' });
const side = h('aside', { className: 'orchestra-drawer', hidden: true });
const root = h('div', { id: 'orchestra', hidden: true }, head, main, side);

export const isOrchestraOpen = (): boolean => open;
const current = () => list.find(({ id }) => id === currentId);
/** Cards that wait for the user, in any orchestra. */
const waitingIn = (orchestra: Orchestra) => orchestra.cards.filter((card) => card.answer === null);
export const orchestraWaiting = (): number => list.reduce((sum, orchestra) => sum + waitingIn(orchestra).length, 0);
export const orchestraOf = (key: string): Orchestra | undefined => list.find((orchestra) => orchestra.key === key);

export function toggleOrchestra(): void {
  if (open) return closeOrchestra();
  open = true;
  root.hidden = false;
  chat?.start();
  memberChat?.start();
  enterPane(root, 0);
  void readGlances();
  glanceTimer = window.setInterval(() => void readGlances(), GLANCE_MS);
  render();
  setTimeout(() => root.querySelector<HTMLElement>('textarea')?.focus());
}

export function closeOrchestra(): void {
  if (!open) return;
  open = false;
  root.hidden = true;
  clearInterval(glanceTimer);
  chat?.stop();
  memberChat?.stop();
  render();
}

export function showOrchestra(id: string): void {
  choose(id);
  if (!open) toggleOrchestra();
}

async function readGlances(): Promise<void> {
  const orchestra = current();
  if (!orchestra) return;
  glances = new Map((await window.lora.getGlances(orchestra.id)).map((glance) => [glance.key, glance]));
  render();
}

function choose(id: string | null): void {
  currentId = id;
  preferences.set('orchestra', id);
  closeDrawer();
  render();
}

function openTerminal(key: string): void {
  closeOrchestra();
  void openSession(key);
}

const cardTools = {
  showMember: (id: string) => openDrawer({ kind: 'member', id }),
  openTerminal,
  changeTeam: () => openDrawer({ kind: 'team' }),
};

// ---- the start ----

const chosen = new Set<string>();
let startFolder = '';
let startAccount = '';

/** The account with the most room is the one to start with. */
function bestAccount(): string {
  const { accounts } = store.app;
  const saved = preferences.get<string>('lastAccount', '');
  const first = accounts.find(({ id, signedIn }) => id === saved && signedIn) ?? accounts.find(({ signedIn }) => signedIn) ?? accounts[0];
  return (first && suggestAccount(accounts, first.id, Date.now())?.id) ?? first?.id ?? '';
}

const candidates = (): SessionView[] => store.app.sessions.filter((session) => inMode(session) && !session.archived && !orchestraOf(session.key)).sort((a, b) => b.lastActivity - a.lastActivity);
const folders = () => [...new Map(candidates().filter(({ project }) => project).map(({ project }) => [project.toLowerCase(), project])).values()].slice(0, 12);

function pickRow(session: SessionView, checked: boolean, change: (on: boolean) => void): HTMLElement {
  return h(
    'label',
    { className: 'pick-row' },
    h('input', { type: 'checkbox', checked, onChange: (event: Event) => change((event.target as HTMLInputElement).checked) }),
    h('span', {}, h('span', { className: 'title' }, sessionTitle(session)), h('small', {}, `${folderName(session.project)} · ${ago(session.lastActivity, Date.now(), store.app.settings.language)}`)),
    accountTag(session.accountId),
  );
}

/** A list of sessions to tick, with a search above it when it is long. */
function sessionPicker(isOn: (key: string) => boolean, change: (key: string, on: boolean) => void): HTMLElement {
  const rows = h('div', { className: 'pick-list' });
  const search = h('input', { type: 'text', placeholder: t('sidebar.search'), 'aria-label': t('sidebar.search'), onInput: () => draw() });
  const draw = () => {
    const words = search.value.toLocaleLowerCase(store.app.settings.language);
    const sessions = candidates().filter((session) => isOn(session.key) || `${session.title} ${session.project}`.toLocaleLowerCase(store.app.settings.language).includes(words));
    sessions.sort((a, b) => Number(isOn(b.key)) - Number(isOn(a.key)));
    rows.replaceChildren(...sessions.slice(0, PICK_LIMIT).map((session) => pickRow(session, isOn(session.key), (on) => change(session.key, on))));
  };
  draw();
  return h('div', { className: 'picker' }, search, rows);
}

function startScreen(): HTMLElement {
  startAccount ||= bestAccount();
  startFolder ||= folders()[0] ?? '';
  const count = h('small', {});
  const showCount = () => (count.textContent = chosen.size ? t('orchestra.chosen', { count: chosen.size }) : t('orchestra.chosenNone'));
  showCount();
  const folder = h('select', { 'aria-label': t('newSession.folder') });
  const fillFolders = () => folder.replaceChildren(...[...new Set([startFolder, ...folders()])].filter(Boolean).map((path) => h('option', { value: path, selected: path === startFolder, title: path }, folderName(path))), h('option', { value: '' }, t('orchestra.otherFolder')));
  fillFolders();
  folder.addEventListener('change', async () => {
    const picked = folder.value || (await window.lora.pickFolder());
    if (picked) startFolder = picked;
    fillFolders();
  });
  const account = h('select', { 'aria-label': t('newSession.account'), onChange: () => (startAccount = account.value) }, ...store.app.accounts.filter(({ signedIn }) => signedIn).map(({ id, name }) => h('option', { value: id, selected: id === startAccount }, name)));
  const write = composer(t('orchestra.what'), async (text) => {
    if (!startFolder || !startAccount) {
      toast(t('orchestra.needsFolder'));
      return 'missing';
    }
    const made = await window.lora.createOrchestra({ accountId: startAccount, cwd: startFolder, members: [...chosen], text });
    if ('error' in made) {
      toast(t('chat.notOpen'));
      return 'not-open';
    }
    chosen.clear();
    list = await window.lora.getOrchestras();
    choose(made.id);
    // Claude Code takes a moment to start, so the first words are shown right away.
    queueMicrotask(() => chat?.addSent(text));
    return null;
  });
  const earlier = list.slice(0, 8);
  return h(
    'div',
    { className: 'orchestra-start' },
    h('div', { className: 'orb' }),
    h('h2', {}, t('orchestra.startTitle')),
    h('p', { className: 'dim' }, t('orchestra.startBody')),
    write,
    h('div', { className: 'start-where' }, h('label', {}, h('span', {}, t('newSession.folder')), folder), h('label', {}, h('span', {}, t('newSession.account')), account)),
    h('details', { className: 'start-team', open: chosen.size > 0 }, h('summary', {}, h('strong', {}, t('orchestra.team')), ' ', count), sessionPicker((key) => chosen.has(key), (key, on) => {
      if (on) chosen.add(key);
      else chosen.delete(key);
      showCount();
    })),
    earlier.length > 0 &&
      h(
        'section',
        { className: 'start-earlier' },
        h('h3', {}, t('orchestra.earlier')),
        ...earlier.map((orchestra) =>
          h(
            'div',
            {},
            h('button', { type: 'button', className: 'earlier-open', onClick: () => choose(orchestra.id) }, h('span', { className: 'title' }, orchestra.name), h('small', {}, `${folderName(orchestra.cwd)} · ${t('orchestra.members', { count: orchestra.members.length })} · ${ago(orchestra.cards.at(-1)?.at ?? orchestra.createdAt, Date.now(), store.app.settings.language)}`)),
            h('button', { type: 'button', className: 'earlier-remove', title: t('orchestra.remove'), 'aria-label': t('orchestra.remove'), onClick: () => void removeOrchestra(orchestra) }, '×'),
          ),
        ),
      ),
  );
}

async function removeOrchestra(orchestra: Orchestra): Promise<void> {
  if (!(await confirmDialog(t('orchestra.removeTitle'), t('orchestra.removeBody', { name: orchestra.name }), t('orchestra.remove')))) return;
  await window.lora.removeOrchestra(orchestra.id);
  if (currentId === orchestra.id) choose(null);
}

// ---- the team ----

function doing(session: SessionView | undefined, key: string): string {
  if (!session) return t('orchestra.missing');
  if (session.status === 'waiting') return t('session.waiting');
  const glance = glances.get(key);
  if (session.status === 'running') return glance?.tool ? `${glance.tool} ${glance.text}` : t('session.running');
  return glance?.text || t('orchestra.idle');
}

function memberCard(member: OrchestraMember): Part {
  const session = findSession(member.key);
  const text = doing(session, member.key);
  const active = drawer?.kind === 'member' && drawer.id === member.id;
  const status = session?.status ?? 'done';
  return {
    key: member.id,
    sign: JSON.stringify([member.name, status, text, active, session?.accountId, session?.project, store.app.settings.language]),
    build: () =>
      h(
        'button',
        { type: 'button', className: `member ${status}${active ? ' active' : ''}${status === 'running' ? ' glow' : ''}`, data: { focus: member.id }, title: text, onClick: () => openDrawer(active ? null : { kind: 'member', id: member.id }) },
        h('span', { className: 'member-name' }, statusMark(session), h('span', { className: 'title' }, member.name)),
        h('span', { className: 'member-now' }, text),
        session && h('small', {}, accountTag(session.accountId), ` · ${folderName(session.project)}`),
      ),
  };
}

const teamParts = (orchestra: Orchestra): Part[] => [
  part('head', h('h3', {}, t('orchestra.team'), h('small', {}, t('status.running', { count: orchestra.members.filter(({ key }) => findSession(key)?.status === 'running').length })))),
  ...orchestra.members.map(memberCard),
  part('add', h('button', { type: 'button', className: 'team-change', data: { focus: 'add' }, onClick: () => openDrawer({ kind: 'team' }) }, t('orchestra.changeMembers'))),
];

// ---- the drawer ----

function closeDrawer(): void {
  memberChat?.dispose();
  memberChat = null;
  drawer = null;
  side.hidden = true;
  side.replaceChildren();
}

function openDrawer(next: Drawer): void {
  closeDrawer();
  drawer = next;
  const orchestra = current();
  if (next && orchestra) {
    const content = next.kind === 'member' ? memberDrawer(orchestra, next.id) : next.kind === 'team' ? teamDrawer(orchestra) : next.kind === 'rules' ? rulesDrawer(orchestra) : logDrawer(orchestra);
    side.className = `orchestra-drawer of-${next.kind}`;
    side.replaceChildren(h('button', { type: 'button', className: 'drawer-close', title: t('common.close'), 'aria-label': t('common.close'), onClick: () => openDrawer(null) }, '×'), ...content);
    side.hidden = false;
    side.querySelector<HTMLElement>('textarea, input')?.focus();
  }
  render();
}

const drawerState = h('div', { className: 'drawer-state' });

/** The conversation of a session of the team, where the user can also write. */
function memberDrawer(orchestra: Orchestra, id: string): Node[] {
  const member = orchestra.members.find((candidate) => candidate.id === id);
  if (!member) return [];
  const { key } = member;
  const view = new ChatView(key, 'all');
  memberChat = view;
  view.start();
  return [
    h('h2', {}, member.name),
    drawerState,
    view.element,
    composer(t('orchestra.writeTo', { name: member.name }), (text) => window.lora.orchestraSayTo(orchestra.id, member.key, text), (text) => view.addSent(text)),
  ];
}

function drawMemberState(orchestra: Orchestra): void {
  if (drawer?.kind !== 'member') return;
  const { id } = drawer;
  const member = orchestra.members.find((candidate) => candidate.id === id);
  if (!member) return openDrawer(null);
  memberChat?.setKey(member.key);
  const session = findSession(member.key);
  const running = session?.status === 'running';
  drawParts(drawerState, [
    part('what', h('span', {}, statusMark(session), ' ', t(`session.${session?.status ?? 'done'}`), ' · ', accountTag(session?.accountId ?? '') || '', ` · ${folderName(session?.project ?? '')}`)),
    part('space', h('span', { className: 'spacer' })),
    ...(running ? [part('stop', h('button', { type: 'button', className: 'button', onClick: () => void window.lora.interrupt(member.key) }, t('orchestra.interrupt')))] : []),
    part('terminal', h('button', { type: 'button', className: 'button', onClick: () => openTerminal(member.key) }, t('orchestra.openTerminal'))),
    part('out', h('button', { type: 'button', className: 'button', onClick: () => void window.lora.setOrchestraMembers(orchestra.id, orchestra.members.filter((other) => other !== member).map((other) => other.key)) }, t('orchestra.takeOut'))),
  ]);
  const approval = waitingIn(orchestra).filter((card) => card.kind === 'approval' && card.member === id);
  memberChat?.setInserts([], approval.map((card) => cardInsert(orchestra, card, cardTools)));
}

function teamDrawer(orchestra: Orchestra): Node[] {
  const keys = new Set(orchestra.members.map(({ key }) => key));
  return [
    h('h2', {}, t('orchestra.team')),
    h('p', { className: 'dim' }, t('orchestra.teamHint')),
    sessionPicker((key) => keys.has(key), (key, on) => {
      if (on) keys.add(key);
      else keys.delete(key);
      void window.lora.setOrchestraMembers(orchestra.id, [...keys]);
    }),
  ];
}

function rulesDrawer(orchestra: Orchestra): Node[] {
  const { rules, id } = orchestra;
  const save = (patch: Partial<typeof rules>) => void window.lora.setOrchestraRules(id, patch);
  const modes: [Autonomy, string, string][] = [
    ['ask', t('orchestra.modeAsk'), t('orchestra.modeAskHint')],
    ['plan', t('orchestra.modePlan'), t('orchestra.modePlanHint')],
    ['free', t('orchestra.modeFree'), t('orchestra.modeFreeHint')],
  ];
  const most = h('output', {}, String(rules.maxRunning));
  const range = h('input', { type: 'range', min: '1', max: '12', value: String(rules.maxRunning), 'aria-label': t('orchestra.atOnce'), onInput: () => (most.textContent = range.value), onChange: () => save({ maxRunning: Number(range.value) }) });
  const allowed = new Set(rules.accounts ?? store.app.accounts.map((account) => account.id));
  const toggle = (label: string, hint: string, checked: boolean, change: (on: boolean) => void) =>
    h('label', { className: 'toggle' }, h('input', { type: 'checkbox', checked, onChange: (event: Event) => change((event.target as HTMLInputElement).checked) }), h('span', {}, label, hint && h('small', {}, hint)));
  return [
    h('h2', {}, t('orchestra.rules')),
    h('h3', {}, t('orchestra.howFree')),
    ...modes.map(([mode, label, hint]) => h('label', { className: 'toggle' }, h('input', { type: 'radio', name: 'autonomy', checked: rules.autonomy === mode, onChange: () => save({ autonomy: mode }) }), h('span', {}, label, h('small', {}, hint)))),
    h('p', { className: 'dim' }, t('orchestra.alwaysAsks')),
    h('h3', {}, t('orchestra.atOnce'), ' ', most),
    range,
    toggle(t('orchestra.guard'), t('orchestra.guardHint'), rules.limitGuard, (limitGuard) => save({ limitGuard })),
    h('h3', {}, t('orchestra.newIn')),
    ...store.app.accounts.map((account) =>
      toggle(account.name, '', allowed.has(account.id), (on) => {
        if (on) allowed.add(account.id);
        else allowed.delete(account.id);
        save({ accounts: allowed.size === store.app.accounts.length ? null : [...allowed] });
      }),
    ),
  ];
}

function logDrawer(orchestra: Orchestra): Node[] {
  const { language } = store.app.settings;
  return [
    h('h2', {}, t('orchestra.log')),
    h('p', { className: 'dim' }, t('orchestra.logHint')),
    ...(orchestra.log.length ? orchestra.log.toReversed().map((entry) => h('details', { className: 'log-entry' }, h('summary', {}, h('small', {}, `${clock(entry.at, Date.now(), language)} · ${t(entry.by === 'user' ? 'orchestra.youTo' : 'orchestra.leadTo', { name: entry.name })}`), h('span', {}, entry.text.slice(0, 140))), h('pre', {}, entry.text))) : [h('p', { className: 'empty' }, t('orchestra.logEmpty'))]),
  ];
}

// ---- drawing ----

function drawHead(orchestra: Orchestra | undefined): void {
  const button = (key: string, label: string, run: () => void, on = false) => part(key, h('button', { type: 'button', className: 'head-button', data: { focus: key }, 'aria-pressed': String(on), onClick: run }, label));
  const layouts = (['chat', 'stage'] as const).map((id) =>
    h('button', { type: 'button', 'aria-pressed': String(layout === id), onClick: () => ((layout = id), preferences.set('orchestraLayout', id), render(), queueMicrotask(() => chat?.toEnd())) }, t(id === 'chat' ? 'orchestra.layoutChat' : 'orchestra.layoutStage')),
  );
  drawParts(head, [
    part('name', h('h1', { className: 'title' }, orchestra?.name ?? t('orchestra.title'))),
    part('drag', h('span', { className: 'drag' })),
    ...(orchestra
      ? [
          part('layout', h('div', { className: 'segments', role: 'group', 'aria-label': t('orchestra.layout') }, ...layouts)),
          button('rules', t('orchestra.rules'), () => openDrawer(drawer?.kind === 'rules' ? null : { kind: 'rules' }), drawer?.kind === 'rules'),
          button('log', t('orchestra.log'), () => openDrawer(drawer?.kind === 'log' ? null : { kind: 'log' }), drawer?.kind === 'log'),
          button('terminal', t('orchestra.leadTerminal'), () => openTerminal(orchestra.key)),
          button('stop', t('orchestra.stopAll'), () => void window.lora.orchestraStop(orchestra.id)),
          button('new', t('orchestra.new'), () => choose(null)),
        ]
      : []),
  ]);
}

const busyLine = (): Part => part('busy', h('div', { className: 'chat-busy' }, h('span', { className: 'orb small' }), t('orchestra.thinking')));

/** The one thing that matters now: what waits for the user, else what the lead said last. */
function drawStage(orchestra: Orchestra): void {
  const waiting = waitingIn(orchestra);
  const lead = findSession(orchestra.key);
  const last = orchestra.cards.findLast((card) => card.kind !== 'event' && !(card.kind === 'approval' || card.kind === 'action'));
  const words = chat?.lastWords;
  const thinking = lead?.status === 'running';
  const result = !waiting.length && last?.kind === 'result' && last.at >= (words?.at ?? 0) - 60_000 ? last : null;
  const shown = waiting.length ? waiting : result ? [result] : [];
  // What was said before the card is old by now.
  const current = words && !(shown[0] && words.at < shown[0].at) ? words.text.slice(0, 700) : '';
  drawParts(stage, [
    part('orb', h('div', { className: `orb${thinking ? ' busy' : ''}` })),
    part('words', h('div', { className: 'stage-words' }, thinking ? t('orchestra.thinking') : current || (shown.length ? '' : t('orchestra.ready')))),
    ...shown.map((card) => cardInsert(orchestra, card, cardTools)),
  ]);
}

let writeFor = '';

function draw(): void {
  if (!open) return;
  const orchestra = current();
  drawHead(orchestra);
  root.classList.toggle('stage', layout === 'stage' && orchestra !== undefined);
  if (!orchestra) {
    chat?.dispose();
    chat = null;
    chatOf = '';
    writeFor = '';
    // Not drawn again while the user is choosing or writing.
    const sign = `${store.app.settings.language}${store.app.accounts.map(({ id, signedIn }) => id + signedIn)}${store.app.indexing}${list.map(({ id }) => id)}`;
    drawParts(main, [{ key: 'start', sign, build: startScreen }]);
    return;
  }
  if (!chat || chatOf !== orchestra.id) {
    chat?.dispose();
    chat = new ChatView(orchestra.key, 'none');
    chat.onChange = render;
    chatOf = orchestra.id;
    chat.start();
  }
  chat.setKey(orchestra.key);
  if (writeFor !== `${orchestra.id}${store.app.settings.language}`) {
    writeFor = `${orchestra.id}${store.app.settings.language}`;
    const { id } = orchestra;
    footer.replaceChildren(composer(t('orchestra.write'), (text) => window.lora.orchestraSay(id, text), (text) => chat?.addSent(text) ?? (() => undefined)));
  }
  const lead = findSession(orchestra.key);
  chat.setInserts(orchestra.cards.map((card) => cardInsert(orchestra, card, cardTools)), lead?.status === 'running' ? [busyLine()] : []);
  if (layout === 'stage') drawStage(orchestra);
  else drawParts(stage, []);
  drawParts(team, teamParts(orchestra));
  const feed = chat.element;
  drawParts(main, [
    { key: 'team', sign: '', build: () => team },
    { key: `chat:${orchestra.id}`, sign: '', build: () => feed },
    { key: 'stage', sign: '', build: () => stage },
    { key: 'write', sign: '', build: () => footer },
  ]);
  drawMemberState(orchestra);
}

function onEscape(event: KeyboardEvent): void {
  if (!open || event.key !== 'Escape' || isDialogOpen() || document.querySelector('.menu, .inbox')) return;
  event.preventDefault();
  if (drawer) openDrawer(null);
}

export function mountOrchestra(): void {
  document.body.append(root);
  onTerminal.add(closeOrchestra);
  document.addEventListener('keydown', onEscape);
  const take = (next: Orchestra[]) => {
    list = next;
    render();
  };
  window.lora.onOrchestras((text) => take(JSON.parse(text) as Orchestra[]));
  void window.lora.getOrchestras().then(take);
  onRender(draw);
}
