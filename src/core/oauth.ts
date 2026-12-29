import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { all, count, get, insert, json, now, run } from './db.ts';
import { cleanAreas, isLevel, levelOfKey, type Area, type Level } from './key-scope.ts';
import { t } from './i18n.ts';
import { option } from './options.ts';
import { requestOutside } from './outside.ts';
import { siteUrl } from './render.ts';
import { newKey } from './tokens.ts';
import { isRequired } from './two-factor.ts';
import { can, digest, findUser, inTurn, type User } from './users.ts';

/**
 * Letting an assistant in without copying a key. The application sends the person here, the
 * person says how far it may go, and the application gets a key of its own that lives for an hour
 * and is renewed. Only public clients are served, so every exchange is tied by PKCE to the browser
 * in which it began.
 */
export const isOauthOn = (): boolean => !!option('api_mcp') && !option('ai_off');
export const mcpAddress = (): string => siteUrl('/api/mcp');
export const issuer = (): string => siteUrl('/').replace(/\/$/, '');
const LEVELS_ASKED: Level[] = ['read', 'draft', 'write'];
export const SCOPES = LEVELS_ASKED.join(' ');

export const resourceMetadata = () => ({
  resource: mcpAddress(),
  authorization_servers: [issuer()],
  scopes_supported: LEVELS_ASKED,
  bearer_methods_supported: ['header'],
  resource_name: option('site_title'),
});
export const serverMetadata = () => ({
  issuer: issuer(),
  authorization_endpoint: siteUrl('/admin/connect'),
  token_endpoint: siteUrl('/api/oauth/token'),
  registration_endpoint: siteUrl('/api/oauth/register'),
  revocation_endpoint: siteUrl('/api/oauth/revoke'),
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'],
  revocation_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  scopes_supported: LEVELS_ASKED,
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
});

/** A refusal in the words of the protocol, for the application and not for a person. */
export class OauthError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/* Applications */
export interface Client {
  id: string;
  name: string;
  redirects: string[];
  /** The address the application is known by, when it describes itself there. */ host: string;
}
const LOOPBACK = ['127.0.0.1', '[::1]', 'localhost'];
const isLoopback = (url: URL): boolean => url.protocol === 'http:' && LOOPBACK.includes(url.hostname);
/** Schemes that would run something in the browser or read a file instead of waking an application. */
const HARMFUL = ['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:', 'http:', 'ws:', 'wss:', 'ftp:', 'view-source:'];
export function isRedirect(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1000 || /[\s"'<>\\;,]/.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.hash || url.username || url.password) return false;
  return url.protocol === 'https:' || isLoopback(url) || !HARMFUL.includes(url.protocol);
}
/** The exact address given before; a program on somebody's computer may listen on another port each time. */
export function knowsRedirect(client: Client, value: string): boolean {
  if (!isRedirect(value)) return false;
  if (client.redirects.includes(value)) return true;
  const url = new URL(value);
  if (!isLoopback(url)) return false;
  return client.redirects.some((item) => {
    const known = new URL(item);
    return isLoopback(known) && known.hostname === url.hostname && known.pathname === url.pathname && known.search === url.search;
  });
}
const readName = (value: unknown, instead: string): string =>
  (typeof value === 'string' ? value : '')
    // Characters that change the direction of the text could make a name look like another one.
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, 80) || instead;
const readRedirects = (value: unknown): string[] => {
  const list = Array.isArray(value) ? value : [];
  if (!list.length || list.length > 20 || !list.every(isRedirect))
    throw new OauthError('invalid_redirect_uri', 'redirect_uris are not valid');
  return list;
};
const noSecret = (data: Record<string, unknown>): void => {
  if (!['none', undefined].includes(data.token_endpoint_auth_method as string | undefined))
    throw new OauthError('invalid_client_metadata', 'Only public clients are supported: token_endpoint_auth_method must be none');
};

const CLIENT = 'oauth-client';
const CODE = 'oauth-code';
const USED = 'oauth-used';
const keep = (kind: string, ref: string, data: unknown): Promise<unknown> =>
  insert('plugin_records', { plugin: 'core', kind, ref, data: JSON.stringify(data), created_at: now() });
const kept = (kind: string, ref: string) =>
  get(
    "SELECT id, data, created_at FROM {plugin_records} WHERE plugin = 'core' AND kind = ? AND ref = ? ORDER BY id DESC LIMIT 1",
    kind,
    ref,
  );
const drop = async (id: number): Promise<boolean> => (await run('DELETE FROM {plugin_records} WHERE id = ?', id)).changes > 0;
const ago = (time: number): string => new Date(Date.now() - time).toISOString();

const PER_HOUR = 20;
const MOST = 1000;
/** Writes down an application that has no address of its own to describe itself. */
export async function registerClient(data: Record<string, unknown>, address: string): Promise<Record<string, unknown>> {
  const redirects = readRedirects(data.redirect_uris);
  // Programs that ask for a secret but can live without one are told in the answer that there is none.
  const from = digest(address);
  const id = await inTurn('oauth-register', async () => {
    const recent = await all<{ data: string }>(
      "SELECT data FROM {plugin_records} WHERE plugin = 'core' AND kind = ? AND created_at > ?",
      CLIENT,
      ago(36e5),
    );
    if (recent.filter((row) => json<{ from?: string }>(row.data, {}).from === from).length >= PER_HOUR)
      throw new OauthError('temporarily_unavailable', 'Too many registrations from this address', 429);
    if ((await count("SELECT COUNT(*) FROM {plugin_records} WHERE plugin = 'core' AND kind = ?", CLIENT)) >= MOST) {
      await pruneClients(864e5);
      if ((await count("SELECT COUNT(*) FROM {plugin_records} WHERE plugin = 'core' AND kind = ?", CLIENT)) >= MOST)
        throw new OauthError('temporarily_unavailable', 'Too many registrations', 429);
    }
    const made = `app-${randomBytes(18).toString('base64url')}`;
    await keep(CLIENT, made, { name: readName(data.client_name, t('Aplikacja bez nazwy')), redirects, from });
    return made;
  });
  return {
    client_id: id,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: readName(data.client_name, ''),
    redirect_uris: redirects,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  };
}
const isDocument = (id: string): boolean => {
  if (id.length > 480 || !URL.canParse(id)) return false;
  const url = new URL(id);
  return url.protocol === 'https:' && url.pathname !== '/' && !url.hash && !url.username && !url.password && !/\/\.{1,2}(\/|$)/.test(id);
};
const HOUR = 36e5;
/** The document under an address that is also the name of the application. What it says of itself counts only for its own host. */
async function describedClient(id: string): Promise<Client> {
  const ref = digest(id);
  const known = await kept(CLIENT, ref);
  if (known && known.created_at > ago(HOUR)) return json(known.data, {}) as Client;
  const answer = await requestOutside(id, {
    headers: { accept: 'application/json' },
    limit: 65_536,
    signal: AbortSignal.timeout(8000),
    redirect: 'manual',
  }).catch(() => null);
  const data = answer?.status === 200 ? json<Record<string, unknown>>(answer.body.toString('utf8'), {}) : {};
  if (data.client_id !== id) throw new OauthError('invalid_client', 'The client metadata document is missing or names another client', 401);
  noSecret(data);
  const { host } = new URL(id);
  const client: Client = { id, name: readName(data.client_name, host), redirects: readRedirects(data.redirect_uris), host };
  if (known) await drop(known.id);
  await keep(CLIENT, ref, client);
  return client;
}
export async function findClient(id: string): Promise<Client> {
  if (isDocument(id)) return describedClient(id);
  const row = /^app-[\w-]{24}$/.test(id) ? await kept(CLIENT, id) : undefined;
  if (!row) throw new OauthError('invalid_client', 'Unknown client', 401);
  const data = json<{ name?: string; redirects?: string[] }>(row.data, {});
  return { id, name: data.name ?? id, redirects: data.redirects ?? [], host: '' };
}

/* The question asked of a person */
export interface Question {
  client: Client;
  redirect: string;
  state: string | null;
  challenge: string;
  /** What the application would like; the person decides. */ asked: Level;
}
const sameResource = (value: string | null): boolean => value === null || value.replace(/\/$/, '') === mcpAddress().replace(/\/$/, '');
/** Address to go back to, with the answer added to what the application had there. */
export function goBack(redirect: string, answer: Record<string, string | null>): string {
  const url = new URL(redirect);
  for (const [name, value] of Object.entries({ ...answer, iss: issuer() })) if (value !== null) url.searchParams.set(name, value);
  return url.href;
}
/**
 * Reads what an application asks for. A wrong application or address is an error to show here,
 * because nobody may be sent to an address that was not checked; other faults go back to it.
 */
export async function readQuestion(query: URLSearchParams): Promise<Question | { back: string }> {
  for (const name of query.keys())
    if (query.getAll(name).length > 1) throw new OauthError('invalid_request', `The parameter ${name.slice(0, 40)} is given twice`);
  const client = await findClient(query.get('client_id') ?? '');
  const redirect = query.get('redirect_uri') ?? (client.redirects.length === 1 ? client.redirects[0] : '');
  if (!knowsRedirect(client, redirect)) throw new OauthError('invalid_redirect_uri', 'redirect_uri does not match the application');
  const state = query.get('state');
  const back = (error: string, description: string) => ({ back: goBack(redirect, { error, error_description: description, state }) });
  if (query.get('response_type') !== 'code') return back('unsupported_response_type', 'Only the code response type is supported');
  const challenge = query.get('code_challenge') ?? '';
  if (query.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(challenge))
    return back('invalid_request', 'PKCE with S256 is required');
  if (!sameResource(query.get('resource'))) return back('invalid_target', 'Unknown resource');
  const wanted = (query.get('scope') ?? '').split(' ');
  return { client, redirect, state, challenge, asked: LEVELS_ASKED.findLast((level) => wanted.includes(level)) ?? 'draft' };
}
interface Grant {
  user: number;
  client: string;
  name: string;
  redirect: string;
  challenge: string;
  level: Level;
  areas: Area[];
}
const CODE_LIFE = 2 * 6e4;
/** Accepts the question in the name of a person and gives the address to go back to. */
export async function allow(user: User, question: Question, level: unknown, areas: unknown): Promise<string> {
  if (!mayAllow(user)) throw new Error('Nie masz uprawnień do tej operacji.');
  if (!isLevel(level)) throw new Error('Wybierz, na co pozwalasz.');
  const code = randomBytes(32).toString('base64url');
  const { client, redirect, challenge, state } = question;
  await keep(CODE, digest(code), {
    user: user.id,
    client: client.id,
    name: client.host && client.host !== client.name ? `${client.name} (${client.host})` : client.name,
    redirect,
    challenge,
    level,
    areas: cleanAreas(areas),
  } satisfies Grant);
  return goBack(redirect, { code, state });
}
export const mayAllow = (user: User | null): boolean => !!user && can(user, 'use_mcp') && !isRequired(user);
export const refuse = ({ redirect, state }: Question): string => goBack(redirect, { error: 'access_denied', state });

/* Keys */
const LIFE = 3600;
const RENEWAL = 60 * 864e5;
/** An application whose answer got lost on the way asks again with the old key; later the same means a stolen one. */
const GRACE = 30_000;
const PER_PERSON = 30;
const newRefresh = (): string => `pressa_r_${randomBytes(32).toString('base64url')}`;
const answerOf = (access: string, refresh: string, level: Level) => ({
  access_token: access,
  token_type: 'Bearer',
  expires_in: LIFE,
  refresh_token: refresh,
  scope: level,
});
const later = (ms: number): string => new Date(Date.now() + ms).toISOString();
const invalid = (): OauthError => new OauthError('invalid_grant', 'The code or key is not valid any more');

const proves = (verifier: string, challenge: string): boolean => {
  if (!/^[\w.~-]{43,128}$/.test(verifier)) return false;
  const [given, real] = [Buffer.from(createHash('sha256').update(verifier).digest('base64url')), Buffer.from(challenge)];
  return given.length === real.length && timingSafeEqual(given, real);
};
async function fromCode(form: URLSearchParams) {
  const ref = digest(form.get('code') ?? '');
  const row = await kept(CODE, ref);
  if (!row) {
    // The same code for the second time: somebody else has seen it, so what came of it stops as well.
    const used = await kept(USED, ref);
    if (used) await run('DELETE FROM {api_tokens} WHERE id = ?', json<{ token?: number }>(used.data, {}).token ?? 0);
    throw invalid();
  }
  const grant = json<Partial<Grant>>(row.data, {}) as Grant;
  // Whatever the outcome, a code works once.
  if (!(await drop(row.id)) || row.created_at < ago(CODE_LIFE)) throw invalid();
  const redirect = form.get('redirect_uri');
  if (
    grant.client !== form.get('client_id') ||
    (redirect !== null && redirect !== grant.redirect) ||
    !proves(form.get('code_verifier') ?? '', grant.challenge)
  )
    throw invalid();
  const user = await findUser(grant.user);
  if (!user || user.disabled || !mayAllow(user)) throw invalid();
  const [access, refresh] = [newKey(), newRefresh()];
  const id = await insert('api_tokens', {
    user_id: user.id,
    name: grant.name.slice(0, 100),
    token: digest(access),
    writes: grant.level !== 'read',
    drafts: grant.level === 'draft' ? 1 : 0,
    areas: grant.areas.join(','),
    client: grant.client,
    refresh: digest(refresh),
    refresh_until: later(RENEWAL),
    created_at: now(),
    expires_at: later(LIFE * 1000),
  });
  await keep(USED, ref, { token: id });
  const old = await all<{ id: number }>("SELECT id FROM {api_tokens} WHERE user_id = ? AND client <> '' ORDER BY id DESC", user.id);
  for (const extra of old.slice(PER_PERSON)) await run('DELETE FROM {api_tokens} WHERE id = ?', extra.id);
  return answerOf(access, refresh, grant.level);
}
interface Row {
  id: number;
  user_id: number;
  client: string;
  writes: number;
  drafts: number;
  refresh: string;
  refresh_until: string;
  expires_at: string;
}
async function fromRefresh(form: URLSearchParams) {
  const mark = digest(form.get('refresh_token') ?? '');
  const row = await get<Row>('SELECT * FROM {api_tokens} WHERE refresh = ? OR refresh_before = ?', mark, mark);
  if (!row || row.client !== form.get('client_id')) throw invalid();
  const renewed = Date.parse(row.expires_at) - LIFE * 1000;
  if (row.refresh !== mark && renewed < Date.now() - GRACE) {
    await run('DELETE FROM {api_tokens} WHERE id = ?', row.id);
    throw invalid();
  }
  const user = await findUser(row.user_id);
  if (row.refresh_until < now() || !user || user.disabled || !mayAllow(user)) throw invalid();
  const [access, refresh] = [newKey(), newRefresh()];
  const { changes } = await run(
    'UPDATE {api_tokens} SET token = ?, refresh = ?, refresh_before = ?, refresh_until = ?, expires_at = ? WHERE id = ? AND refresh = ?',
    digest(access),
    digest(refresh),
    mark,
    later(RENEWAL),
    later(LIFE * 1000),
    row.id,
    row.refresh,
  );
  if (!changes) throw invalid();
  return answerOf(access, refresh, levelOfKey(row));
}
/** Gives a key for a code from the screen or for the key of renewal. */
export async function exchange(form: URLSearchParams) {
  if (!sameResource(form.get('resource'))) throw new OauthError('invalid_target', 'Unknown resource');
  const kind = form.get('grant_type');
  if (kind === 'authorization_code') return fromCode(form);
  if (kind === 'refresh_token') return fromRefresh(form);
  throw new OauthError('unsupported_grant_type', 'Unknown grant type');
}
/** An application gives its key back. Whether there was such a key is not said. */
export async function revoke(form: URLSearchParams): Promise<void> {
  const mark = digest(form.get('token') ?? '');
  await run(
    "DELETE FROM {api_tokens} WHERE client <> '' AND client = ? AND (token = ? OR refresh = ?)",
    form.get('client_id') ?? '',
    mark,
    mark,
  );
}

const pruneClients = async (age: number): Promise<number> =>
  (
    await run(
      "DELETE FROM {plugin_records} WHERE plugin = 'core' AND kind = ? AND created_at < ? AND ref NOT IN (SELECT client FROM {api_tokens})",
      CLIENT,
      ago(age),
    )
  ).changes;
/** Clears codes nobody has used, applications nobody has let in and keys that ran out. */
export async function pruneOauth(): Promise<number> {
  const codes = await run(
    "DELETE FROM {plugin_records} WHERE plugin = 'core' AND kind IN (?, ?) AND created_at < ?",
    CODE,
    USED,
    ago(864e5),
  );
  const keys = await run("DELETE FROM {api_tokens} WHERE client <> '' AND refresh_until < ?", now());
  return codes.changes + keys.changes + (await pruneClients(30 * 864e5));
}
