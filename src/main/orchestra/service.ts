import { randomUUID } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { limitsAt } from '../../shared/limits';
import {
  type Autonomy,
  type CardAnswer,
  type CardBody,
  type CardOption,
  type ChatPage,
  type CreateOrchestra,
  type Glance,
  LEAD_MARK,
  type LeadAction,
  type Orchestra,
  type OrchestraCard,
  type OrchestraMember,
  type OrchestraProblem,
  type OrchestraRules,
  USER_MARK,
  defaultRules,
} from '../../shared/orchestra';
import type { AccountLimits, ChangesResult, HandoffResult, SessionStatus, SessionView, WorktreeResult } from '../../shared/types';
import { isRecord } from '../util/fs';
import { JsonStore } from '../util/json-store';
import { ChatReader } from './chat';
import { LEAD_ROLE, LEAD_TOOLS, LEAD_WITHOUT, MEMBER_ROLE, MEMBER_WITHOUT } from './lead';
import { answerMcp } from './mcp';
import { isInside, isRoutine } from './rules';

const MAX_CARDS = 200;
const MAX_LOG = 300;
const MAX_HTML = 80_000;
const MAX_PICTURE = 8 * 1024 * 1024;
const GUARD_PERCENT = 80;
/** A session can be done for a moment between two steps. */
const SETTLE_MS = 1_500;
const READY_MS = 15_000;
/** Claude Code may ask something before its first prompt, such as whether to trust the folder. The user can take this long. */
const PATIENCE_MS = 15 * 60_000;
const SUBMIT_MS = 6_000;
/** An approval request holds this much of a command. A longer one is cut, so nobody can judge it. */
const WHOLE_DETAIL = 400;
const REPORT = 1_500;
const QUESTIONS = new Set(['AskUserQuestion', 'ExitPlanMode']);
const PICTURES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

export interface OrchestraAccount {
  id: string;
  name: string;
  signedIn: boolean;
  limits: AccountLimits;
}

/** What the orchestra needs from the rest of the app. */
export interface OrchestraHost {
  sessions(): SessionView[];
  accounts(): OrchestraAccount[];
  transcript(key: string): string | null;
  /** Starts or resumes a session without a visible terminal. */
  open(request: { accountId: string; sessionId?: string; cwd?: string; args: string[] }): Promise<{ ok: true; tabId: string; sessionId: string } | { ok: false; error: string }>;
  close(tabId: string): void;
  /** Claude Code runs and takes messages. */
  isReady(key: string): boolean;
  write(tabId: string, data: string): void;
  answer(tabId: string, allow: boolean): void;
  handoff(key: string, accountId: string): Promise<HandoffResult>;
  changes(key: string): Promise<ChangesResult>;
  addWorktree(folder: string, branch: string): Promise<WorktreeResult>;
  rename(key: string, title: string): Promise<void>;
  /** Tells the user, when the window is not in front, that the lead needs them or is done. */
  notify(key: string, status: SessionStatus): void;
  publish(orchestras: Orchestra[]): void;
  mcpUrl(id: string): string;
  file(name: string): string;
}

const cut = (value: unknown, limit: number): string => (typeof value === 'string' ? value.trim().slice(0, limit) : '');
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

export class Orchestras {
  private readonly store: JsonStore<{ orchestras: Orchestra[] }>;
  private readonly chats = new ChatReader();
  private readonly seen = new Map<string, SessionStatus>();
  private readonly settling = new Map<string, NodeJS.Timeout>();
  /** Messages to one session go one after the other. */
  private readonly sending = new Map<string, Promise<unknown>>();
  private readonly submitted = new Map<string, number>();
  /** Sessions the user has written to. The lead leaves them alone until they are done. */
  private readonly held = new Set<string>();
  private readonly waking = new Set<string>();
  /** Sessions that have been given something from here. What the user does in their terminals is not reported. */
  private readonly tasked = new Set<string>();
  /** Approval requests that were passed on, by session and time. */
  private readonly asked = new Set<string>();
  private publishTimer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    path: string,
    private readonly host: OrchestraHost,
  ) {
    this.store = new JsonStore(path, { orchestras: [] as Orchestra[] });
  }

  list(): Orchestra[] {
    return this.store.get().orchestras;
  }

  /** Sessions that report to a lead do not also call for the user. */
  owns(key: string): boolean {
    return this.list().some((orchestra) => orchestra.key === key || orchestra.members.some((member) => member.key === key));
  }

  stop(): void {
    this.stopped = true;
    for (const timer of this.settling.values()) clearTimeout(timer);
    if (this.publishTimer) clearTimeout(this.publishTimer);
    this.store.set({ orchestras: this.list() });
  }

  // ---- calls from the window ----

  async create({ accountId, cwd, members, text }: CreateOrchestra): Promise<{ id: string } | { error: string }> {
    const orchestra: Orchestra = {
      id: randomUUID(),
      name: text.replace(/\s+/g, ' ').trim().slice(0, 60),
      createdAt: Date.now(),
      accountId,
      cwd,
      key: '',
      members: [],
      rules: defaultRules(),
      planApproved: false,
      cards: [],
      log: [],
      news: [],
      notes: [],
      nextMember: 1,
    };
    this.addMembers(orchestra, members);
    const opened = await this.openLead(orchestra);
    if (!opened.ok) return { error: opened.error };
    this.store.get().orchestras.unshift(orchestra);
    this.changed();
    void this.host.rename(orchestra.key, orchestra.name);
    void this.tellLead(orchestra, text);
    return { id: orchestra.id };
  }

  remove(id: string): void {
    const orchestra = this.find(id);
    if (!orchestra) return;
    for (const key of [orchestra.key, ...orchestra.members.map((member) => member.key)]) {
      const session = this.session(key);
      if (session?.tabId && session.status !== 'running') this.host.close(session.tabId);
    }
    this.store.set({ orchestras: this.list().filter((other) => other !== orchestra) });
    this.changed();
  }

  setMembers(id: string, keys: string[]): void {
    const orchestra = this.find(id);
    if (!orchestra) return;
    const before = orchestra.members;
    orchestra.members = before.filter((member) => keys.includes(member.key));
    const gone = before.filter((member) => !orchestra.members.includes(member));
    const added = this.addMembers(orchestra, keys);
    if (added.length) orchestra.notes.push(`The user added to the team: ${added.map((member) => `${member.name} (${member.id})`).join(', ')}.`);
    if (gone.length) orchestra.notes.push(`The user took out of the team: ${gone.map((member) => member.name).join(', ')}. Leave them alone.`);
    this.changed();
  }

  setRules(id: string, patch: Partial<OrchestraRules>): void {
    const orchestra = this.find(id);
    if (!orchestra) return;
    const { autonomy, maxRunning, accounts, limitGuard } = patch;
    const { rules } = orchestra;
    if (autonomy && (['ask', 'plan', 'free'] satisfies Autonomy[]).includes(autonomy)) rules.autonomy = autonomy;
    if (typeof maxRunning === 'number' && maxRunning >= 1) rules.maxRunning = Math.min(12, Math.round(maxRunning));
    if (accounts === null || Array.isArray(accounts)) rules.accounts = accounts && accounts.map(String);
    if (typeof limitGuard === 'boolean') rules.limitGuard = limitGuard;
    this.changed();
  }

  async say(id: string, text: string): Promise<OrchestraProblem | null> {
    const orchestra = this.find(id);
    if (!orchestra) return 'missing';
    return this.tellLead(orchestra, text);
  }

  /** The user writes to a session of the team. */
  async sayTo(id: string, key: string, text: string): Promise<OrchestraProblem | null> {
    const orchestra = this.find(id);
    const member = orchestra?.members.find((candidate) => candidate.key === key);
    if (!orchestra || !member) return 'missing';
    this.held.add(key);
    const problem = await this.deliver(orchestra, member, text);
    if (problem) {
      this.held.delete(key);
      return problem;
    }
    this.note(orchestra, member.name, text, 'user');
    orchestra.notes.push(`The user wrote to ${member.name} directly: "${text.slice(0, REPORT)}". Leave it alone until it is done.`);
    this.changed();
    return null;
  }

  async answerCard(id: string, cardId: string, { choice, text = '' }: CardAnswer): Promise<void> {
    const orchestra = this.find(id);
    const card = orchestra?.cards.find((candidate) => candidate.id === cardId);
    if (!orchestra || !card || card.answer !== null) return;
    const yes = choice === 0;
    const words = text.trim();
    const more = words ? ` The user adds: "${words}"` : '';
    switch (card.kind) {
      case 'plan':
        card.answer = yes ? 'yes' : 'no';
        orchestra.planApproved = yes;
        orchestra.news.push(yes ? `The user approved the plan. Start.${more}` : `The user did not approve the plan.${more || ' Ask what should change.'}`);
        break;
      case 'options': {
        const option = card.options[choice ?? -1];
        card.answer = option?.title ?? words;
        orchestra.news.push(option ? `The user chose "${option.title}" for "${card.question}".${more}` : `The user took none of the options for "${card.question}".${more}`);
        break;
      }
      case 'ask':
        card.answer = card.choices[choice ?? -1] ?? words;
        orchestra.news.push(`The user answered "${card.question}": "${card.answer}".${card.answer === words ? '' : more}`);
        break;
      case 'approval': {
        const session = this.session(this.memberById(orchestra, card.member)?.key ?? orchestra.key);
        card.answer = yes ? 'yes' : 'no';
        // It may have been answered in the terminal, and something else may be asked by now.
        if (session?.tabId && session.approval?.at === card.askedAt) this.host.answer(session.tabId, yes);
        this.changed();
        return;
      }
      case 'action': {
        card.answer = yes ? 'yes' : 'no';
        this.changed();
        if (!yes) orchestra.news.push(`The user did not allow this: ${card.text.slice(0, 200)}.${more}`);
        else {
          const outcome = await this.perform(orchestra, card.action).catch((error: Error) => `It did not work: ${error.message}`);
          orchestra.news.push(`The user allowed it. ${outcome}`);
        }
        break;
      }
      default:
        return;
    }
    this.changed();
    await this.tellLead(orchestra, '');
  }

  /** Interrupts everything. The conversations stay. */
  stopAll(id: string): void {
    const orchestra = this.find(id);
    if (!orchestra) return;
    for (const key of [orchestra.key, ...orchestra.members.map((member) => member.key)]) {
      this.interrupt(key);
      // What an interrupted session said last is no result.
      this.tasked.delete(key);
    }
    orchestra.news = [];
    orchestra.notes.push('The user stopped everything. Do not go on by yourself.');
    this.card(orchestra, { kind: 'event', event: 'stopped', member: '', name: '' });
  }

  interrupt(key: string): void {
    const session = this.session(key);
    if (session?.tabId && session.status === 'running') this.host.write(session.tabId, '\x1b');
  }

  async chat(key: string, back: boolean): Promise<ChatPage> {
    const path = this.host.transcript(key);
    return path ? this.chats.page(path, back) : { items: [], more: false, version: '' };
  }

  async picture(key: string, item: string, index: number): Promise<string | null> {
    const path = this.host.transcript(key);
    return path ? this.chats.picture(path, item, index) : null;
  }

  async glances(id: string): Promise<Glance[]> {
    const orchestra = this.find(id);
    const keys = orchestra ? [orchestra.key, ...orchestra.members.map((member) => member.key)] : [];
    const glances = await Promise.all(
      keys.map((key) => {
        const path = this.host.transcript(key);
        return path ? this.chats.glance(key, path).catch(() => null) : null;
      }),
    );
    return glances.filter((glance) => glance !== null);
  }

  /** The picture of an option. Only from the folder of the team, because the lead names the file. */
  async optionPicture(id: string, cardId: string, index: number): Promise<string | null> {
    const orchestra = this.find(id);
    const card = orchestra?.cards.find((candidate) => candidate.id === cardId);
    const path = card?.kind === 'options' ? card.options[index]?.image : undefined;
    const type = PICTURES[extname(path ?? '').toLowerCase()];
    if (!orchestra || !path || !type || !this.folders(orchestra).some((folder) => isInside(folder, path))) return null;
    const info = await stat(path).catch(() => null);
    if (!info?.isFile() || info.size > MAX_PICTURE) return null;
    return `data:${type};base64,${(await readFile(path)).toString('base64')}`;
  }

  // ---- what happens in the sessions ----

  /** Claude Code has taken a message. */
  onSubmit(sessionId: string): void {
    this.submitted.set(sessionId, Date.now());
  }

  /** Looks at the sessions after every change. */
  observe(sessions: SessionView[]): void {
    if (!this.list().length) return;
    const byKey = new Map(sessions.map((session) => [session.key, session]));
    for (const orchestra of this.list()) {
      for (const member of orchestra.members) this.observeMember(orchestra, member, byKey.get(member.key));
      const lead = byKey.get(orchestra.key);
      this.observeApproval(orchestra, null, lead);
      const before = this.seen.get(orchestra.key);
      const now = lead?.tabId ? lead.status : undefined;
      if (now) this.seen.set(orchestra.key, now);
      else this.seen.delete(orchestra.key);
      if (now !== 'done') continue;
      if (orchestra.news.length && !this.waking.has(orchestra.id)) void this.wake(orchestra);
      else if (before === 'running' && !this.isBusy(orchestra)) this.host.notify(orchestra.key, 'done');
    }
  }

  private observeMember(orchestra: Orchestra, member: OrchestraMember, session: SessionView | undefined): void {
    this.observeApproval(orchestra, member, session);
    const { key } = member;
    const before = this.seen.get(key);
    const now = session?.tabId ? session.status : undefined;
    if (now === before) return;
    if (now) this.seen.set(key, now);
    else this.seen.delete(key);
    clearTimeout(this.settling.get(key));
    this.settling.delete(key);
    if (before === undefined || now === 'running' || now === 'waiting') return;
    if (now === undefined) {
      this.held.delete(key);
      if (before === 'done') return;
      orchestra.news.push(`${member.name} was closed while it was working.`);
      this.card(orchestra, { kind: 'event', event: 'closed', member: member.id, name: member.name });
      return;
    }
    this.settling.set(
      key,
      setTimeout(() => void this.report(orchestra, member), SETTLE_MS),
    );
  }

  /** A session has finished its turn: the lead gets its last words. */
  private async report(orchestra: Orchestra, member: OrchestraMember): Promise<void> {
    this.settling.delete(member.key);
    this.held.delete(member.key);
    const session = this.session(member.key);
    if (this.stopped || session?.status !== 'done' || !orchestra.members.includes(member) || !this.tasked.delete(member.key)) return;
    const path = this.host.transcript(member.key);
    const words = path ? await this.chats.lastWords(path) : '';
    const account = this.host.accounts().find((candidate) => candidate.id === session.accountId);
    const full = account !== undefined && this.used(account) >= 100;
    orchestra.news.push(
      `${member.name} (${member.id}) stopped working.${full ? ` Its account "${account.name}" has reached its limit, so it may not be finished. You can move it to another account.` : ''} Its last words:\n"""\n${words.slice(-REPORT) || '(none)'}\n"""`,
    );
    this.card(orchestra, { kind: 'event', event: full ? 'limit' : 'done', member: member.id, name: member.name });
    void this.wake(orchestra);
  }

  private observeApproval(orchestra: Orchestra, member: OrchestraMember | null, session: SessionView | undefined): void {
    const id = member?.id ?? '';
    const approval = session?.tabId ? session.approval : null;
    let dirty = false;
    for (const card of orchestra.cards) {
      if (card.kind !== 'approval' || card.member !== id || card.answer !== null || card.askedAt === approval?.at) continue;
      // Answered somewhere else, for example in the terminal.
      card.answer = 'gone';
      dirty = true;
    }
    if (dirty) this.changed();
    if (!approval || !session) return;
    const name = member?.name ?? '';
    const mark = `${session.key}@${approval.at}`;
    if (this.asked.has(mark)) return;
    this.asked.add(mark);
    const { tool, detail, at } = approval;
    if (member && orchestra.rules.autonomy !== 'ask' && isRoutine(tool, detail, session.cwd, detail.length < WHOLE_DETAIL)) {
      orchestra.news.push(`${member.name} (${member.id}) asks for permission to use ${tool}: ${detail}\nThis is routine, so you may answer it with answer_approval. If it does not belong to the task, say no.`);
      void this.wake(orchestra);
      this.changed();
      return;
    }
    this.card(orchestra, { kind: 'approval', member: id, name, tool, detail, askedAt: at, terminal: QUESTIONS.has(tool) });
  }

  // ---- talking to sessions ----

  /** Gives the lead its news once it has time for them. */
  private async wake(orchestra: Orchestra): Promise<void> {
    const lead = this.session(orchestra.key);
    // Without an open lead the news wait for the next words of the user, so nothing starts by itself after a restart.
    if (!orchestra.news.length || !lead?.tabId || lead.status !== 'done') return;
    await this.tellLead(orchestra, '');
  }

  private async tellLead(orchestra: Orchestra, text: string): Promise<OrchestraProblem | null> {
    this.waking.add(orchestra.id);
    try {
      const words = text.trim();
      if (!orchestra.news.length && !words) return null;
      const news = [...orchestra.notes.splice(0), ...orchestra.news.splice(0)];
      const message = news.length ? `${LEAD_MARK} ${news.join('\n\n')}${words ? `\n${USER_MARK}\n${words}` : ''}` : words;
      this.changed();
      const problem = await this.deliver(orchestra, null, message);
      if (problem) {
        orchestra.news.unshift(...news);
        this.changed();
      }
      return problem;
    } finally {
      this.waking.delete(orchestra.id);
    }
  }

  private deliver(orchestra: Orchestra, member: OrchestraMember | null, text: string): Promise<OrchestraProblem | null> {
    const id = member?.key ?? orchestra.key;
    if (member) this.tasked.add(id);
    const mine = (this.sending.get(id) ?? Promise.resolve()).then(() => this.type(orchestra, member, text)).catch((): OrchestraProblem => 'not-delivered');
    this.sending.set(id, mine);
    return mine;
  }

  /** Opens the session when it is closed, then pastes the text and presses Enter, as the user would. */
  private async type(orchestra: Orchestra, member: OrchestraMember | null, text: string): Promise<OrchestraProblem | null> {
    const key = () => member?.key ?? orchestra.key;
    if (!this.session(key())?.tabId) {
      const opened = member ? await this.openMember(member) : await this.openLead(orchestra);
      if (!opened.ok) return 'not-open';
    }
    const problem = await this.ready(orchestra, member);
    if (problem) return problem;
    const session = this.session(key());
    if (!session?.tabId) return 'not-open';
    const { tabId, id } = session;
    // Everything but line breaks and tabs would be a key press in the terminal.
    const clean = text.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '');
    const start = Date.now();
    const idle = session.status === 'done';
    this.host.write(tabId, `\x1b[200~${clean}\x1b[201~`);
    await wait(300);
    this.host.write(tabId, '\r');
    // A busy session takes it from its queue later and says nothing now.
    if (!idle) return null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (await this.until(() => (this.submitted.get(id) ?? 0) >= start, SUBMIT_MS)) return null;
      if (!attempt) this.host.write(tabId, '\r');
    }
    return 'not-delivered';
  }

  /** Waits until the session takes messages. A question of Claude Code in the terminal is for the user. */
  private async ready(orchestra: Orchestra, member: OrchestraMember | null): Promise<OrchestraProblem | null> {
    const key = member?.key ?? orchestra.key;
    const started = () => this.host.isReady(key);
    if (!started()) {
      if (!(await this.until(started, READY_MS))) {
        const card = this.card(orchestra, { kind: 'event', event: 'stuck', member: member?.id ?? '', name: member?.name ?? '' });
        const open = await this.until(() => started() || !this.session(key)?.tabId, PATIENCE_MS);
        orchestra.cards = orchestra.cards.filter((other) => other !== card);
        this.changed();
        if (!open || !started()) return 'not-open';
      }
      await wait(700);
    }
    return this.session(key)?.status === 'waiting' ? 'waiting' : null;
  }

  private async until(check: () => boolean, patience: number): Promise<boolean> {
    for (const end = Date.now() + patience; Date.now() < end && !this.stopped; await wait(150)) if (check()) return true;
    return check();
  }

  private async openLead(orchestra: Orchestra) {
    const config = this.host.file(`${orchestra.id}.mcp.json`);
    const role = this.host.file('lead.md');
    await writeFile(config, JSON.stringify({ mcpServers: { lora: { type: 'http', url: this.host.mcpUrl(orchestra.id) } } }));
    await writeFile(role, LEAD_ROLE);
    const args = ['--mcp-config', config, '--append-system-prompt-file', role, '--allowedTools', 'mcp__lora', '--disallowedTools', LEAD_WITHOUT.join(',')];
    const opened = await this.host.open({ accountId: orchestra.accountId, cwd: orchestra.cwd, ...(orchestra.key && this.host.transcript(orchestra.key) && { sessionId: orchestra.key.split(':').at(-1)! }), args });
    if (opened.ok) orchestra.key = `${orchestra.accountId}:${opened.sessionId}`;
    return opened;
  }

  private async memberArgs(): Promise<string[]> {
    const role = this.host.file('member.md');
    await writeFile(role, MEMBER_ROLE);
    return ['--append-system-prompt-file', role, '--disallowedTools', MEMBER_WITHOUT.join(',')];
  }

  private async openMember(member: OrchestraMember) {
    const session = this.session(member.key);
    if (!session) return { ok: false as const, error: 'session-missing' };
    if (session.live) return { ok: false as const, error: 'session-live' };
    return this.host.open({ accountId: session.accountId, sessionId: session.id, args: await this.memberArgs() });
  }

  // ---- the tools of the lead ----

  onMcp(id: string, message: Record<string, unknown>): Promise<object | null> {
    const orchestra = this.find(id);
    return answerMcp(message, LEAD_TOOLS, (name, input) => {
      if (!orchestra) throw new Error('This team is gone.');
      return this.runTool(orchestra, name, input);
    });
  }

  private async runTool(orchestra: Orchestra, name: string, input: Record<string, unknown>): Promise<string> {
    const member = () => this.memberOf(orchestra, input.session);
    switch (name) {
      case 'team':
        return this.describeTeam(orchestra);
      case 'read_session': {
        const path = this.host.transcript(member().key);
        if (!path) return 'Nothing has been said in it yet.';
        const { items } = await this.chats.page(path);
        const count = Math.min(100, Math.max(1, Number(input.entries) || 20));
        return items
          .filter((item) => item.text || item.tool)
          .slice(-count)
          .map((item) => (item.from === 'tool' ? `- ${item.tool}: ${item.text.slice(0, 200)}` : `${item.from === 'user' ? 'TOLD' : 'SAID'}: ${item.text.slice(0, 2_000)}${item.images ? ` [${item.images} pictures]` : ''}`))
          .join('\n');
      }
      case 'changes': {
        const result = await this.host.changes(member().key);
        if (!result.ok) return `Not known: ${result.error}`;
        const lines = result.files.slice(0, 100).map((file) => `${file.kind} ${file.path} +${file.added ?? '?'} -${file.removed ?? '?'}`);
        return `Branch ${result.branch ?? '?'}, ${result.total} files changed\n${lines.join('\n')}`;
      }
      case 'show_plan': {
        const jobs = list(input.jobs).map((job) => ({ title: cut(job.title, 120), detail: cut(job.detail, 300), who: cut(job.who, 60), account: cut(job.account, 60) }));
        if (!jobs.length) throw new Error('The plan has no jobs.');
        const title = cut(input.title, 120);
        if (title) orchestra.name = title;
        orchestra.planApproved = orchestra.rules.autonomy === 'free';
        this.replaceOpen(orchestra, 'plan');
        const card = this.card(orchestra, { kind: 'plan', title, jobs });
        if (orchestra.rules.autonomy !== 'free') return this.asking(orchestra);
        card.answer = '';
        return 'Shown. The user lets you work freely, so start.';
      }
      case 'show_options': {
        const options = list(input.options).slice(0, 6).map((option): CardOption => ({ title: cut(option.title, 80), detail: cut(option.detail, 200), html: cut(option.html, MAX_HTML), image: cut(option.image, 1_000) }));
        if (options.length < 2) throw new Error('Give at least two options.');
        this.card(orchestra, { kind: 'options', question: cut(input.question, 300), note: cut(input.note, 500), options });
        return this.asking(orchestra);
      }
      case 'ask': {
        const choices = Array.isArray(input.choices) ? input.choices.map((choice) => cut(choice, 120)).filter(Boolean).slice(0, 5) : [];
        this.card(orchestra, { kind: 'ask', question: cut(input.question, 500), note: cut(input.note, 500), choices });
        return this.asking(orchestra);
      }
      case 'show_result': {
        const items = list(input.items).map((item) => ({ title: cut(item.title, 200), detail: cut(item.detail, 300) }));
        const card = this.card(orchestra, { kind: 'result', title: cut(input.title, 200), items });
        card.answer = '';
        // What the user wants next is a new plan.
        orchestra.planApproved = false;
        return 'Shown.';
      }
      case 'send': {
        const target = member();
        return this.gate(orchestra, { type: 'send', member: target.id, text: cut(input.text, 50_000) });
      }
      case 'start_session': {
        const account = input.account ? this.accountOf(input.account) : this.host.accounts().find(({ id }) => id === orchestra.accountId)!;
        return this.gate(orchestra, {
          type: 'start',
          name: cut(input.name, 60) || 'Session',
          accountId: account.id,
          folder: cut(input.folder, 1_000) || orchestra.cwd,
          branch: cut(input.branch, 120),
          text: cut(input.text, 50_000),
        });
      }
      case 'move_session':
        return this.gate(orchestra, { type: 'move', member: member().id, accountId: this.accountOf(input.account).id });
      case 'answer_approval': {
        const target = member();
        const session = this.session(target.key);
        const approval = session?.approval;
        if (!session?.tabId || !approval) return 'It does not ask for anything any more.';
        if (orchestra.rules.autonomy === 'ask' || !isRoutine(approval.tool, approval.detail, session.cwd, approval.detail.length < WHOLE_DETAIL)) throw new Error('Only the user can answer this one. It is on their screen.');
        this.host.answer(session.tabId, input.allow === true);
        return 'Answered.';
      }
      case 'stop':
        this.interrupt(member().key);
        return 'Interrupted.';
      default:
        throw new Error(`There is no tool "${name}".`);
    }
  }

  private asking(orchestra: Orchestra): string {
    this.host.notify(orchestra.key, 'waiting');
    return 'The user sees it now. End your turn. The answer comes as a message.';
  }

  /** Work starts only by the rules of the user. What they want to be asked about becomes a card. */
  private async gate(orchestra: Orchestra, action: LeadAction): Promise<string> {
    const { rules } = orchestra;
    if ('text' in action && !action.text) throw new Error('The text is empty.');
    if (rules.autonomy === 'plan' && !orchestra.planApproved) throw new Error('The user has not approved a plan yet. Show one with show_plan and end your turn.');
    const member = 'member' in action ? this.memberById(orchestra, action.member) : undefined;
    const session = member && this.session(member.key);
    if (member && this.held.has(member.key)) throw new Error(`The user is talking to ${member.name}. Leave it alone until you hear that it is done.`);
    if (action.type === 'send' && session?.status === 'waiting') throw new Error(`${member!.name} waits for an answer to a permission request first.`);
    if (session?.live && !session.tabId) throw new Error(`${member!.name} is open in another program. The user has to close it there first.`);
    const accountId = 'accountId' in action ? action.accountId : (session?.accountId ?? '');
    const account = this.host.accounts().find(({ id }) => id === accountId);
    if (!account?.signedIn) throw new Error('That account is not signed in.');
    if (action.type !== 'send' && rules.accounts && !rules.accounts.includes(accountId)) throw new Error(`The user does not allow new sessions in "${account.name}".`);
    if (action.type !== 'move' && session?.status !== 'running') {
      const running = orchestra.members.filter(({ key }) => this.session(key)?.status === 'running').length;
      if (running >= rules.maxRunning) throw new Error(`${running} sessions work already, and the user allows ${rules.maxRunning} at once. Send this when one is done.`);
    }
    const reason =
      action.type === 'start' && !this.folders(orchestra).some((folder) => isInside(folder, action.folder)) ? 'folder'
      : rules.limitGuard && this.used(account) >= GUARD_PERCENT && session?.status !== 'running' ? 'limit'
      : rules.autonomy === 'ask' ? 'rule'
      : null;
    if (!reason) return this.perform(orchestra, action);
    const name = action.type === 'start' ? action.name : member!.name;
    this.card(orchestra, { kind: 'action', reason, name, account: account.name, text: 'text' in action ? action.text : '', action });
    return `${reason === 'limit' ? `The account "${account.name}" is at ${this.used(account)}%, so the user is asked first. ` : ''}${this.asking(orchestra)}`;
  }

  private async perform(orchestra: Orchestra, action: LeadAction): Promise<string> {
    if (action.type === 'start') return this.startMember(orchestra, action);
    const member = this.memberById(orchestra, action.member);
    if (!member) return 'That session is not in the team any more.';
    if (action.type === 'move') return this.move(orchestra, member, action.accountId);
    this.note(orchestra, member.name, action.text, 'lead');
    // The lead must not wait for Claude Code to start. It hears about it when it fails.
    void this.deliver(orchestra, member, action.text).then((problem) => this.failed(orchestra, member, problem));
    return `${member.name} has it. You will be told when it is done.`;
  }

  private failed(orchestra: Orchestra, member: OrchestraMember, problem: OrchestraProblem | null): void {
    if (!problem || this.stopped) return;
    orchestra.news.push(`The message to ${member.name} (${member.id}) could not be delivered: ${problem}.`);
    this.changed();
    void this.wake(orchestra);
  }

  private async startMember(orchestra: Orchestra, action: Extract<LeadAction, { type: 'start' }>): Promise<string> {
    let cwd = action.folder;
    if (action.branch) {
      const made = await this.host.addWorktree(cwd, action.branch);
      if (!made.ok) throw new Error(`The folder for the branch could not be made: ${made.reason}`);
      cwd = made.cwd;
    }
    const opened = await this.host.open({ accountId: action.accountId, cwd, args: await this.memberArgs() });
    if (!opened.ok) throw new Error(`The session could not be started: ${opened.error}`);
    const taken = new Set(orchestra.members.map(({ name }) => name));
    let name = action.name;
    for (let number = 2; taken.has(name); number++) name = `${action.name} ${number}`;
    const member: OrchestraMember = { id: `m${orchestra.nextMember++}`, key: `${action.accountId}:${opened.sessionId}`, name, own: true };
    orchestra.members.push(member);
    this.card(orchestra, { kind: 'event', event: 'started', member: member.id, name });
    this.note(orchestra, name, action.text, 'lead');
    void this.host.rename(member.key, name);
    void this.deliver(orchestra, member, action.text).then((problem) => this.failed(orchestra, member, problem));
    return `${name} (${member.id}) is started in ${cwd} and has its task. You will be told when it is done.`;
  }

  private async move(orchestra: Orchestra, member: OrchestraMember, accountId: string): Promise<string> {
    const session = this.session(member.key);
    if (session?.tabId) this.host.close(session.tabId);
    this.seen.delete(member.key);
    const result = await this.host.handoff(member.key, accountId);
    if (!result.ok) throw new Error(`It could not be moved: ${result.error}`);
    member.key = `${accountId}:${result.sessionId}`;
    this.card(orchestra, { kind: 'event', event: 'moved', member: member.id, name: member.name });
    return `${member.name} goes on in the other account. Send it a message to continue.`;
  }

  private describeTeam(orchestra: Orchestra): string {
    const accounts = this.host.accounts();
    const { rules } = orchestra;
    const nameOf = (id: string) => accounts.find((account) => account.id === id)?.name ?? '?';
    const members = orchestra.members.map((member) => {
      const session = this.session(member.key);
      if (!session) return { id: member.id, name: member.name, state: 'missing' };
      return {
        id: member.id,
        name: member.name,
        title: session.title,
        state: this.held.has(member.key) ? 'talking to the user' : session.status === 'done' ? 'idle' : session.status,
        account: nameOf(session.accountId),
        folder: session.cwd,
        branch: session.branch,
        lastActive: new Date(session.lastActivity).toISOString(),
      };
    });
    return JSON.stringify(
      {
        yourFolder: orchestra.cwd,
        members,
        accounts: accounts.map((account) => ({ name: account.name, usedPercent: this.used(account), signedIn: account.signedIn, newSessionsAllowed: !rules.accounts || rules.accounts.includes(account.id) })),
        rules: { planNeedsApproval: rules.autonomy !== 'free', everyStepIsAsked: rules.autonomy === 'ask', atOnce: rules.maxRunning },
        planApproved: orchestra.planApproved,
      },
      null,
      1,
    );
  }

  // ---- small things ----

  private find(id: string): Orchestra | undefined {
    return this.list().find((orchestra) => orchestra.id === id);
  }

  private session(key: string): SessionView | undefined {
    return this.host.sessions().find((session) => session.key === key);
  }

  private memberById(orchestra: Orchestra, id: string): OrchestraMember | undefined {
    return orchestra.members.find((member) => member.id === id);
  }

  private memberOf(orchestra: Orchestra, wanted: unknown): OrchestraMember {
    const name = cut(wanted, 200).toLowerCase();
    const found = orchestra.members.find((member) => member.id === name) ?? orchestra.members.find((member) => member.name.toLowerCase() === name);
    if (!found) throw new Error(`There is no "${cut(wanted, 60)}" in the team. It has: ${orchestra.members.map((member) => `${member.name} (${member.id})`).join(', ') || 'nobody'}.`);
    return found;
  }

  private accountOf(wanted: unknown): OrchestraAccount {
    const name = cut(wanted, 200).toLowerCase();
    const found = this.host.accounts().find((account) => account.name.toLowerCase() === name);
    if (!found) throw new Error(`There is no account "${cut(wanted, 60)}".`);
    return found;
  }

  private used({ limits }: OrchestraAccount): number {
    const { fiveHour, weekly } = limitsAt(limits, Date.now());
    return Math.floor(Math.max(fiveHour.usedPercent ?? 0, weekly.usedPercent ?? 0));
  }

  private folders(orchestra: Orchestra): string[] {
    return [orchestra.cwd, ...orchestra.members.flatMap(({ key }) => [this.session(key)?.cwd, this.session(key)?.project])].filter((folder): folder is string => Boolean(folder));
  }

  private isBusy(orchestra: Orchestra): boolean {
    return orchestra.members.some(({ key }) => this.session(key)?.status === 'running') || orchestra.cards.some((card) => card.answer === null && card.kind !== 'event');
  }

  private addMembers(orchestra: Orchestra, keys: string[]): OrchestraMember[] {
    const added: OrchestraMember[] = [];
    for (const key of keys) {
      const session = this.session(key);
      if (!session || key === orchestra.key || orchestra.members.some((member) => member.key === key)) continue;
      const member = { id: `m${orchestra.nextMember++}`, key, name: session.title.slice(0, 60) || 'Session', own: false };
      orchestra.members.push(member);
      added.push(member);
    }
    return added;
  }

  /** Only the newest plan can be approved. */
  private replaceOpen(orchestra: Orchestra, kind: OrchestraCard['kind']): void {
    for (const card of orchestra.cards) if (card.kind === kind && card.answer === null) card.answer = 'gone';
  }

  private card(orchestra: Orchestra, body: CardBody): OrchestraCard {
    const card: OrchestraCard = { id: randomUUID(), at: Date.now(), answer: body.kind === 'event' ? '' : null, ...body };
    orchestra.cards = [...orchestra.cards, card].slice(-MAX_CARDS);
    if (body.kind === 'approval') this.host.notify(orchestra.key, 'waiting');
    this.changed();
    return card;
  }

  private note(orchestra: Orchestra, name: string, text: string, by: 'lead' | 'user'): void {
    orchestra.log = [...orchestra.log, { at: Date.now(), name, text, by }].slice(-MAX_LOG);
    this.changed();
  }

  private changed(): void {
    if (this.stopped) return;
    this.publishTimer ??= setTimeout(() => {
      this.publishTimer = null;
      this.store.set({ orchestras: this.list() });
      this.host.publish(this.list());
    }, 60);
  }
}
