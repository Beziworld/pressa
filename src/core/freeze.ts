import { AsyncLocalStorage } from 'node:async_hooks';
import { now, onWrite } from './db.ts';
import { language, t } from './i18n.ts';
import { option, setOption } from './options.ts';

/**
 * Frozen changes: the site and the panel can be read as usual, and nothing people see on them
 * changes. It serves the last copy before a move, a dispute about what was published, or a repair.
 *
 * Three things keep it. Requests that would write are answered with 503 before any code of a screen
 * or a plugin runs. Tasks and long work that change content wait. The tables of content refuse a
 * statement that has come another way, so a forgotten entrance fails and does not write.
 *
 * What the site notes for itself goes on: sessions and signing in, the log of events, statistics,
 * faults, the state of tasks and the messages that already wait for sending.
 */
export class Frozen extends Error {
  readonly status = 503;
  constructor() {
    super('Zmiany są teraz wstrzymane. Możesz czytać i przeglądać, a zapisać spróbuj później.');
  }
}
/** The longest note, which people also see on the site. */
export const NOTE_LENGTH = 300;
/** Seconds after which a program should try again when nobody has said how long it takes. */
const AGAIN = 600;

const ended = (): boolean => {
  const until = option('read_only_until');
  return !!until && until <= now();
};
export const isFrozen = (): boolean => option('read_only') === true && !ended();
/** The moment the last freezing ended, or an empty text. One with an end finishes by itself, without anybody writing it down. */
export const thawedAt = (): string => (option('read_only') && ended() ? option('read_only_until') : option('read_only_over'));

export async function freeze({ note = '', until = '' }: { note?: string; until?: string } = {}): Promise<void> {
  if (until && !(Date.parse(until) > Date.now())) throw new Error('Koniec musi być w przyszłości.');
  await setOption('read_only_over', isFrozen() ? option('read_only_over') : thawedAt());
  await setOption('read_only_note', note.trim().slice(0, NOTE_LENGTH));
  await setOption('read_only_until', until ? new Date(until).toISOString() : '');
  await setOption('read_only', true);
}
export async function thaw(): Promise<void> {
  const over = isFrozen() ? now() : thawedAt();
  await setOption('read_only', false);
  await setOption('read_only_over', over);
  await setOption('read_only_until', '');
  await setOption('read_only_note', '');
}
/** What people read when something was not saved: the reason of the owner and the end, when they are known. */
export function frozenText(): string {
  const until = option('read_only_until');
  return [
    t('Zmiany są teraz wstrzymane. Możesz czytać i przeglądać, a zapisać spróbuj później.'),
    option('read_only_note'),
    until &&
      t('Zapisywanie wróci {date}.', {
        date: new Date(until).toLocaleString(language(), { timeZone: option('timezone'), dateStyle: 'medium', timeStyle: 'short' }),
      }),
  ]
    .filter(Boolean)
    .join(' ');
}
/** Seconds for `Retry-After`: never past the end that was given, and at least a minute. */
export function tryAgainIn(at = Date.now()): number {
  const left = Math.ceil((Date.parse(option('read_only_until')) - at) / 1000);
  return Number.isFinite(left) ? Math.max(60, Math.min(AGAIN, left)) : AGAIN;
}

const READING = ['GET', 'HEAD', 'OPTIONS'];
/**
 * Screens whose forms still work, with the names of the actions. Everything here either writes
 * nothing people see, or lets somebody in, or takes a copy, or ends the freezing.
 */
const SCREENS: [path: RegExp, actions: string[] | null][] = [
  [/^\/admin\/(login|passkey|reset|sure)$/, null],
  [/^\/admin\/security$/, ['enable', 'disable', 'renew', 'end-session', 'end-others', 'add-passkey', 'remove-passkey', 'remove-token']],
  [/^\/admin\/tools$/, ['freeze', 'thaw', 'safe', 'export', 'files']],
  [/^\/admin\/transfer$/, ['config-export', 'config-compare', 'content-export', 'content-plan']],
  [/^\/admin\/x\/backup\/[\w-]+$/, ['create', 'check', 'send']],
  [/^\/admin\/pulse$/, ['database']],
];
/** Addresses for programs and scripts of the panel that take data and change nothing people see. */
const PROGRAMS =
  /^(?:\/admin\/api\/(?:block|spelling|pattern-text|plain)|\/admin\/media\/zip|\/admin\/themes\/export|\/api\/(?:graphql|mcp|oauth\/token|oauth\/revoke)|\/pressa\/(?:schedule|hub|copy|move|litespeed|seen|vitals|scripts|unblock|sso\/.+))$/;

/** Whether the action of a screen may run while changes are frozen. */
export const isActionOpen = (path: string, action: string): boolean => {
  const screen = SCREENS.find(([pattern]) => pattern.test(path.replace(/\/+$/, '')));
  return !!screen && (!screen[1] || screen[1].includes(action));
};
/**
 * Whether a request has to be refused before it reaches any code. The screens of the list go on to
 * `handle()`, which knows the action; GraphQL and MCP decide by what was asked for.
 */
export function isRefused(method: string, address: string, query: URLSearchParams, isOpenRoute: (key: string) => boolean): boolean {
  if (READING.includes(method)) return false;
  const path = address.replace(/\/+$/, '') || '/';
  if (PROGRAMS.test(path) || SCREENS.some(([pattern]) => pattern.test(path))) return false;
  if (path === '/pressa/config') return !['export', 'compare'].includes(query.get('mode') ?? '');
  return !(path.startsWith('/pressa/') && isOpenRoute(path.slice(8)));
}

/** Tables with what people see. The words after a name are the only statements they refuse; without them every one is refused. */
const CONTENT: Record<string, string> = {
  posts: '',
  post_meta: '',
  revisions: '',
  terms: '',
  term_links: '',
  co_authors: '',
  menus: '',
  field_groups: '',
  comments: '',
  drafts: '',
  planned_changes: '',
  approvals: '',
  editorial_notes: '',
  media_folders: '',
  // A file learns its weight and colours when somebody first looks at it, and a link counts how often it was opened.
  media: 'insert delete',
  share_links: 'insert',
  // An account notes when it was last here and may set a new password.
  users: 'insert delete',
};
/** Tables in which the site keeps its own notes. Plugins and programs that only read may still leave a trace there. */
const NOTES = new Set(
  `options sessions users password_resets login_challenges passkey_challenges sso_marks two_factor passkeys api_tokens api_repeats activity
  schedule jobs outbox mail_log faults pulse vitals not_found searches bot_visits blocks redirects presence live_people news media share_links
  st_events st_sums st_search nl_hits nl_links nl_sends pc_plays doc_visits field_facts fact_state links schema_version`.split(/\s+/),
);
const strict = new AsyncLocalStorage<true>();
/** Runs code that should only read: while changes are frozen it may write nothing but the notes of the site. */
export const strictly = <T>(work: () => T): T => (isFrozen() ? strict.run(true, work) : work());

/** Throws when a statement would change what is frozen. */
export function checkWrite(sql: string): void {
  if (!isFrozen()) return;
  const [, verb, table] = /^\s*(INSERT|REPLACE|UPDATE|DELETE)\b[^{]*\{(\w+)\}/i.exec(sql) ?? [];
  if (!table) return;
  const kinds = Object.hasOwn(CONTENT, table) ? CONTENT[table] : null;
  const content = kinds !== null && (!kinds || kinds.includes(verb.toLowerCase()));
  if (content || (strict.getStore() && !NOTES.has(table))) throw new Frozen();
}
/** Set by the server when it starts. Commands on the server itself, such as restoring a copy, stay free. */
export const watchWrites = (): void => onWrite(checkWrite);
