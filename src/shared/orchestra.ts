/** Types of the orchestra: one session that leads others, and the only one the user has to talk to. */

/** "ask" asks before every step, "plan" works on its own once the plan is approved, "free" starts right away. */
export type Autonomy = 'ask' | 'plan' | 'free';

export interface OrchestraRules {
  autonomy: Autonomy;
  /** How many sessions of the team may work at the same time. */
  maxRunning: number;
  /** Accounts in which new sessions may be started. Null allows all of them. */
  accounts: string[] | null;
  /** Ask before giving work to an account whose limit is nearly used up. */
  limitGuard: boolean;
}

export interface OrchestraMember {
  /** Short and never used again, so the lead can name it. */
  id: string;
  key: string;
  name: string;
  /** The lead has started it. */
  own: boolean;
}

export interface PlanJob {
  title: string;
  detail: string;
  /** The member or the new session that does it. */
  who: string;
  account: string;
}

export interface CardOption {
  title: string;
  detail: string;
  /** A page without scripts that shows what the option looks like. */
  html: string;
  /** Absolute path of a picture in the folder of a member. */
  image: string;
}

/** What waits until the user has allowed it. */
export type LeadAction =
  | { type: 'send'; member: string; text: string }
  | { type: 'start'; name: string; accountId: string; folder: string; branch: string; text: string }
  | { type: 'move'; member: string; accountId: string };

export type CardBody =
  | { kind: 'plan'; title: string; jobs: PlanJob[] }
  | { kind: 'options'; question: string; note: string; options: CardOption[] }
  | { kind: 'ask'; question: string; note: string; choices: string[] }
  | { kind: 'result'; title: string; items: { title: string; detail: string }[] }
  | { kind: 'approval'; member: string; name: string; tool: string; detail: string; askedAt: number; terminal: boolean }
  | { kind: 'action'; reason: 'rule' | 'limit' | 'folder'; name: string; text: string; account: string; action: LeadAction }
  | { kind: 'event'; event: 'done' | 'closed' | 'started' | 'moved' | 'limit' | 'stuck' | 'stopped'; member: string; name: string };

/** `answer` is null while it waits for the user. For cards that need none it is an empty text. */
export type OrchestraCard = { id: string; at: number; answer: string | null } & CardBody;

export interface OrchestraLogEntry {
  at: number;
  name: string;
  text: string;
  by: 'lead' | 'user';
}

export interface Orchestra {
  id: string;
  name: string;
  createdAt: number;
  accountId: string;
  cwd: string;
  /** The session of the lead. */
  key: string;
  members: OrchestraMember[];
  rules: OrchestraRules;
  planApproved: boolean;
  cards: OrchestraCard[];
  log: OrchestraLogEntry[];
  /** What the lead still has to be told, as soon as it has time. */
  news: string[];
  /** What it hears together with the next news. Nothing of this is worth waking it. */
  notes: string[];
  nextMember: number;
}

export type OrchestraProblem = 'not-open' | 'busy' | 'waiting' | 'not-delivered' | 'missing';
export interface CreateOrchestra {
  accountId: string;
  cwd: string;
  members: string[];
  text: string;
}

export interface CardAnswer {
  /** The place of the chosen option, or 0 for yes and 1 for no. */
  choice?: number;
  text?: string;
}

/** One thing in a conversation, as the chat shows it. */
export interface ChatItem {
  id: string;
  at: number;
  from: 'user' | 'claude' | 'tool';
  text: string;
  /** For tools: which one, and what for. */
  tool: string;
  /** Pictures in it. They are read one by one when they come into view. */
  images: number;
}

export interface ChatPage {
  items: ChatItem[];
  /** There is more before these. */
  more: boolean;
  /** Changes whenever the items do. */
  version: string;
}

/** What the last thing a session did or said was. */
export interface Glance {
  key: string;
  tool: string;
  text: string;
}

export const LEAD_MARK = '[lora]';
/** Stands between news for the lead and the words of the user, when both are in one message. */
export const USER_MARK = '[user]';

export const defaultRules = (): OrchestraRules => ({ autonomy: 'plan', maxRunning: 4, accounts: null, limitGuard: true });

/** The part of a message that the user has written, or an empty text for news from the app. */
export function userPart(text: string): string {
  if (!text.startsWith(LEAD_MARK)) return text;
  const at = text.indexOf(`\n${USER_MARK}\n`);
  return at < 0 ? '' : text.slice(at + USER_MARK.length + 2);
}
