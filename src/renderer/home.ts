import { folderName } from '../shared/text';
import type { SessionView } from '../shared/types';
import { accountLabel, accountTag } from './account-label';
import { addAccount, newSession, openSession, signIn } from './actions';
import { drawParts, h } from './dom';
import { ago } from './format';
import { keysFor, spaced } from './keys';
import { limitRings } from './limit-rings';
import { settingsDialog } from './settings';
import { statusMark } from './status';
import { inMode, sessionTitle, store, t } from './store';

const CARDS = 3;
const PROJECTS = 6;
const INSTALL_PAGE = 'https://code.claude.com/docs/en/setup';

const newest = (): SessionView[] => store.app.sessions.filter((session) => inMode(session) && !session.archived).sort((a, b) => b.lastActivity - a.lastActivity);

function card(session: SessionView, now: number): HTMLElement {
  const waiting = session.status === 'waiting';
  const time = ago(session.lastActivity, now, store.app.settings.language);
  return h(
    'button',
    { className: `home-card${waiting ? ' waiting' : session.status === 'running' ? ' glow' : ''}`, onClick: () => void openSession(session.key) },
    h('span', { className: 'home-card-head' }, statusMark(session), h('span', { className: 'title' }, sessionTitle(session))),
    h('span', { className: 'dim home-card-line' }, [folderName(session.project), waiting ? t('session.waiting') : time].filter(Boolean).join(' · ')),
    h('span', { className: 'home-card-line' }, accountTag(session.accountId), h('span', { className: 'home-go' }, t(session.live ? 'session.open' : 'tab.resume'))),
  );
}

function projects(sessions: SessionView[], now: number): HTMLElement[] {
  const found = new Map<string, { cwd: string; count: number; last: number }>();
  for (const { project, lastActivity } of sessions) {
    if (!project) continue;
    const id = project.toLowerCase();
    const known = found.get(id);
    if (known) known.count++;
    else found.set(id, { cwd: project, count: 1, last: lastActivity });
  }
  return [...found.values()].slice(0, PROJECTS).map(({ cwd, count, last }) =>
    h(
      'div',
      { className: 'home-project' },
      h('span', { className: 'title', title: cwd }, folderName(cwd)),
      h('span', { className: 'dim' }, t('home.count', { count })),
      h('time', { className: 'dim' }, ago(last, now, store.app.settings.language)),
      h('button', { className: 'button', 'aria-label': t('sidebar.newInFolder', { folder: folderName(cwd) }), onClick: () => void newSession({ cwd }) }, t('sidebar.newSession')),
    ),
  );
}

const key = (id: 'palette' | 'newSession' | 'shortcuts', label: string) => keysFor(id) && h('span', {}, h('kbd', {}, spaced(keysFor(id))), ' ', label);

/** What the window shows while no tab is open: where to go on, where to start, and how much room there is. */
export function drawHome(parent: HTMLElement): void {
  const now = Date.now();
  const { accounts, claudeFound, indexing, settings } = store.app;
  const sessions = newest();
  const recent = [...sessions].sort((a, b) => Number(b.status === 'waiting') - Number(a.status === 'waiting')).slice(0, CARDS);
  const build = () => {
    const list = projects(sessions, now);
    return h(
      'div',
      { className: 'home' },
      h(
        'header',
        {},
        h('h1', {}, t(recent.length ? 'home.title' : 'home.empty')),
        accounts.length > 0 && claudeFound && h('button', { className: 'button primary', onClick: () => void newSession() }, t('sidebar.newSession')),
      ),
      !claudeFound &&
        h(
          'div',
          { className: 'home-problem', role: 'alert' },
          h('p', {}, t('error.claude-not-found')),
          h('button', { className: 'button', onClick: () => window.lora.openExternal(INSTALL_PAGE) }, t('guide.install')),
          h('button', { className: 'button', onClick: () => void window.lora.findClaude() }, t('guide.lookAgain')),
          h('button', { className: 'button', onClick: () => void settingsDialog('terminal') }, t('sidebar.settings')),
        ),
      !accounts.length && h('div', { className: 'home-problem' }, h('p', {}, t('sidebar.noAccounts')), h('button', { className: 'button primary', onClick: () => void addAccount() }, t('sidebar.addAccount'))),
      !recent.length && accounts.length > 0 && h('p', { className: 'dim' }, t(indexing ? 'sidebar.indexing' : settings.codeMode ? 'sidebar.noCodeSessions' : 'home.emptyBody')),
      recent.length > 0 && h('div', { className: 'home-cards' }, ...recent.map((session) => card(session, now))),
      h(
        'div',
        { className: 'home-columns' },
        list.length > 0 && h('section', {}, h('h2', {}, t('home.projects')), ...list),
        accounts.length > 0 &&
          h(
            'section',
            {},
            h('h2', {}, t('settings.accounts')),
            ...accounts.map((account) =>
              h(
                'div',
                { className: 'home-account' },
                accountLabel(account),
                account.signedIn ? limitRings(account, now) : h('button', { className: 'button', onClick: () => void signIn(account.id) }, t('account.signIn')),
              ),
            ),
          ),
      ),
      h('footer', {}, key('palette', t('home.palette')), key('newSession', t('home.newSession')), key('shortcuts', t('home.shortcuts'))),
    );
  };
  const minute = Math.floor(now / 60_000);
  const seen = [recent, accounts, claudeFound, indexing, settings.language, settings.shortcuts, settings.codeMode, minute, sessions.length, sessions[0]?.lastActivity];
  drawParts(parent, [{ key: 'home', sign: JSON.stringify(seen), build }]);
}
