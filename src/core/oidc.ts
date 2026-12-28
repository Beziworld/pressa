import { createHash, createPublicKey, randomBytes, verify, type webcrypto } from 'node:crypto';
import { accountOf, putMark, secretOf, takeMark, type Person, type Provider } from './company.ts';
import { get, now, run, update } from './db.ts';
import { decrypt, encrypt } from './options.ts';
import { siteUrl } from './render.ts';
import { endAccess, type User } from './users.ts';
import { isWithin } from './util.ts';

/** Signing in over OpenID Connect: the code flow with PKCE, for Google, Microsoft and any other system that speaks it. */
interface Setup {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
  token_endpoint_auth_methods_supported?: string[];
  scopes_supported?: string[];
}
type Claims = Record<string, any>;
type Key = webcrypto.JsonWebKey;
const LEEWAY = 120;
const HOUR = 36e5;
const store = globalThis as unknown as { __pressaOidc?: Map<string, { data: any; at: number }> };
const kept = (): Map<string, { data: any; at: number }> => (store.__pressaOidc ??= new Map());
export const forgetSetups = (): void => kept().clear();

export const issuerOf = (provider: Pick<Provider, 'kind' | 'issuer' | 'tenant'>): string =>
  provider.kind === 'google'
    ? 'https://accounts.google.com'
    : provider.kind === 'microsoft'
      ? `https://login.microsoftonline.com/${encodeURIComponent(provider.tenant)}/v2.0`
      : provider.issuer.replace(/\/+$/, '');
/** Secrets travel to these addresses, so they have to be protected; a system on the same computer is the exception. */
function safe(address: string): string {
  const url = new URL(address);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    throw new Error('Adres systemu firmowego musi zaczynać się od https://.');
  return address;
}
async function read(address: string, init: RequestInit = {}): Promise<{ status: number; data: any }> {
  let response: Response;
  try {
    response = await fetch(safe(address), { redirect: 'error', signal: AbortSignal.timeout(10_000), ...init });
  } catch (error) {
    throw Object.assign(new Error('System firmowy nie odpowiada. Spróbuj ponownie za chwilę.'), { cause: error, passing: true });
  }
  return { status: response.status, data: await response.json().catch(() => null) };
}
async function remembered(address: string, fresh = false): Promise<any> {
  const known = kept().get(address);
  if (known && !fresh && isWithin(known.at, HOUR)) return known.data;
  const { status, data } = await read(address);
  if (status !== 200 || !data) throw new Error('System firmowy nie podał swoich ustawień. Sprawdź adres.');
  kept().set(address, { data, at: Date.now() });
  return data;
}
export async function setupOf(provider: Pick<Provider, 'kind' | 'issuer' | 'tenant'>): Promise<Setup> {
  const issuer = issuerOf(provider);
  const setup = (await remembered(`${issuer}/.well-known/openid-configuration`)) as Setup;
  if (String(setup.issuer).replace(/\/+$/, '') !== issuer) throw new Error('System firmowy przedstawia się innym adresem niż podany.');
  for (const name of ['authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const) safe(setup[name]);
  return setup;
}

const ALGORITHMS: Record<string, { hash: string; type: string; options?: object }> = {
  RS256: { hash: 'sha256', type: 'RSA' },
  RS384: { hash: 'sha384', type: 'RSA' },
  RS512: { hash: 'sha512', type: 'RSA' },
  PS256: { hash: 'sha256', type: 'RSA', options: { padding: 6, saltLength: 32 } },
  ES256: { hash: 'sha256', type: 'EC', options: { dsaEncoding: 'ieee-p1363' } },
  ES384: { hash: 'sha384', type: 'EC', options: { dsaEncoding: 'ieee-p1363' } },
};
/** Reads a signed token and checks its signature, sender, recipient and time. */
export async function readToken(token: string, provider: Provider, setup: Setup): Promise<Claims> {
  const wrong = (): Error => new Error('Odpowiedź systemu firmowego jest nieprawidłowa. Zaloguj się jeszcze raz.');
  const [head, body, signature] = token.split('.');
  let header: Claims;
  let claims: Claims;
  try {
    header = JSON.parse(Buffer.from(head, 'base64url').toString());
    claims = JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    throw wrong();
  }
  const algorithm = Object.hasOwn(ALGORITHMS, header.alg) ? ALGORITHMS[header.alg] : null;
  if (!algorithm || !signature) throw wrong();
  const find = async (fresh: boolean): Promise<Key[]> =>
    (((await remembered(setup.jwks_uri, fresh)).keys ?? []) as Claims[]).filter(
      (key) => key.kty === algorithm.type && (!key.use || key.use === 'sig') && (!header.kid || key.kid === header.kid),
    );
  // Systems change their keys from time to time, so an unknown one is looked for once more.
  const keys = await find(false).then((list) => (list.length ? list : find(true)));
  const data = Buffer.from(`${head}.${body}`);
  if (
    !keys.some((key) => {
      try {
        return verify(
          algorithm.hash,
          data,
          { key: createPublicKey({ key, format: 'jwk' }), ...algorithm.options },
          Buffer.from(signature, 'base64url'),
        );
      } catch {
        return false;
      }
    })
  )
    throw wrong();
  const time = Date.now() / 1000;
  const audience = [claims.aud].flat();
  if (
    String(claims.iss).replace(/\/+$/, '') !== issuerOf(provider) ||
    !audience.includes(provider.client) ||
    (audience.length > 1 && claims.azp !== provider.client)
  )
    throw wrong();
  if (
    !(Number(claims.iat) < time + LEEWAY) ||
    (claims.exp !== undefined && !(Number(claims.exp) > time - LEEWAY)) ||
    (claims.nbf !== undefined && !(Number(claims.nbf) < time + LEEWAY))
  )
    throw wrong();
  return claims;
}

export const callbackOf = (provider: Provider): string => siteUrl(`/pressa/sso/${provider.id}/callback`);
interface Waiting {
  provider: string;
  nonce: string;
  verifier: string;
  next: string;
  /** When a sign-in that has to be new was asked for, in seconds. */ after?: number;
}
const hash = (text: string): string => createHash('sha256').update(text).digest('base64url');
/** Address of the sign-in page of the firm, and the mark that ties the answer to this browser. */
export async function beginOidc(provider: Provider, next: string, fresh = false): Promise<{ url: string; state: string }> {
  const setup = await setupOf(provider);
  const [state, nonce, verifier] = Array.from({ length: 3 }, () => randomBytes(32).toString('base64url'));
  await putMark(
    `oidc:${hash(state)}`,
    { provider: provider.id, nonce, verifier, next, ...(fresh ? { after: Math.floor(Date.now() / 1000) } : {}) } satisfies Waiting,
    600,
  );
  const url = new URL(setup.authorization_endpoint);
  // A token that lasts lets the site ask every minute whether the account still works.
  const lasting = provider.kind === 'microsoft' || setup.scopes_supported?.includes('offline_access');
  for (const [name, value] of Object.entries({
    response_type: 'code',
    client_id: provider.client,
    redirect_uri: callbackOf(provider),
    scope: `openid email profile${lasting ? ' offline_access' : ''}`,
    state,
    nonce,
    code_challenge: hash(verifier),
    code_challenge_method: 'S256',
    ...(fresh ? { prompt: 'login', max_age: '0' } : {}),
    ...(provider.kind === 'google' ? { access_type: 'offline' } : {}),
  }))
    url.searchParams.set(name, value);
  return { url: url.href, state };
}
async function exchange(provider: Provider, setup: Setup, more: Record<string, string>): Promise<{ status: number; data: any }> {
  const basic = !setup.token_endpoint_auth_methods_supported || setup.token_endpoint_auth_methods_supported.includes('client_secret_basic');
  const secret = secretOf(provider);
  return read(setup.token_endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      ...(basic
        ? {
            Authorization: `Basic ${Buffer.from(`${encodeURIComponent(provider.client)}:${encodeURIComponent(secret)}`).toString('base64')}`,
          }
        : {}),
    },
    body: new URLSearchParams({ ...more, ...(basic ? {} : { client_id: provider.client, client_secret: secret }) }),
  });
}
const list = (value: unknown): string[] => [value ?? []].flat().map(String);
export async function finishOidc(
  provider: Provider,
  params: URLSearchParams,
  cookie: string | undefined,
): Promise<{ user: User; next: string }> {
  const state = params.get('state') ?? '';
  const waiting = state && state === cookie ? await takeMark<Waiting>(`oidc:${hash(state)}`) : null;
  if (!waiting || waiting.provider !== provider.id)
    throw new Error('Logowanie trwało zbyt długo albo zaczęło się w innej przeglądarce. Spróbuj jeszcze raz.');
  if (!params.get('code')) throw new Error('Logowanie w systemie firmowym zostało przerwane.');
  const setup = await setupOf(provider);
  const { status, data } = await exchange(provider, setup, {
    grant_type: 'authorization_code',
    code: params.get('code')!,
    redirect_uri: callbackOf(provider),
    code_verifier: waiting.verifier,
  });
  if (status !== 200 || typeof data?.id_token !== 'string') {
    console.error('[sso]', provider.id, status, String(data?.error ?? '').slice(0, 200));
    throw new Error('System firmowy odrzucił to logowanie. Sprawdź identyfikator i sekret aplikacji.');
  }
  const claims = await readToken(data.id_token, provider, setup);
  if (claims.nonce !== waiting.nonce) throw new Error('Odpowiedź systemu firmowego jest nieprawidłowa. Zaloguj się jeszcze raz.');
  // Systems that say when the person gave the password must name a moment after the question.
  if (waiting.after && claims.auth_time !== undefined && Number(claims.auth_time) < waiting.after - LEEWAY)
    throw new Error('System firmowy nie poprosił o ponowne logowanie. Wyloguj się w nim i spróbuj jeszcze raz.');
  let about: Claims = claims;
  if (!claims.email && setup.userinfo_endpoint && data.access_token) {
    const more = await read(setup.userinfo_endpoint, { headers: { Authorization: `Bearer ${data.access_token}` } });
    if (more.status === 200 && more.data?.sub === claims.sub) about = { ...more.data, ...claims };
  }
  if (about.email_verified === false || about.email_verified === 'false')
    throw new Error('System firmowy nie potwierdził Twojego adresu e-mail.');
  const person: Person = {
    subject: String(claims.sub ?? ''),
    email: String(about.email ?? (provider.kind === 'microsoft' ? about.preferred_username : '') ?? ''),
    name: String(about.name ?? [about.given_name, about.family_name].filter(Boolean).join(' ')),
    groups: [...list(about[provider.groups_field || 'groups']), ...list(about.roles)],
  };
  const user = await accountOf(provider, person);
  if (typeof data.refresh_token === 'string')
    await run(
      'UPDATE {identities} SET renew = ?, checked_at = ?, confirmed_at = ? WHERE provider = ? AND subject = ?',
      encrypt(data.refresh_token),
      now(),
      now(),
      provider.id,
      person.subject,
    );
  return { user, next: waiting.next };
}

/** How long a sign-in lasts without word from the firm, when its system does not answer. */
const GRACE = 15 * 6e4;
const EVERY = 55_000;
/** Asks the system of the firm, at most once a minute, whether the account still works there. False ends the session. */
export async function stillWorks(provider: Provider, userId: number): Promise<boolean> {
  const row = await get(
    'SELECT id, renew, checked_at, confirmed_at FROM {identities} WHERE provider = ? AND user_id = ? ORDER BY seen_at DESC LIMIT 1',
    provider.id,
    userId,
  );
  if (!row) return false;
  if (!row.renew || Date.now() - Date.parse(row.checked_at ?? 0) < EVERY) return true;
  // One request asks and the others go on with what is known.
  if (!(await run('UPDATE {identities} SET checked_at = ? WHERE id = ? AND checked_at = ?', now(), row.id, row.checked_at)).changes)
    return true;
  try {
    const { status, data } = await exchange(provider, await setupOf(provider), {
      grant_type: 'refresh_token',
      refresh_token: decrypt(row.renew),
    });
    if (status === 200) {
      await update('identities', row.id, {
        confirmed_at: now(),
        ...(typeof data?.refresh_token === 'string' ? { renew: encrypt(data.refresh_token) } : {}),
      });
      return true;
    }
    if (status === 400 || status === 401) {
      await update('identities', row.id, { renew: null });
      await endAccess(userId);
      return false;
    }
  } catch (error) {
    if (!(error as { passing?: boolean }).passing) console.error('[sso]', (error as Error).message);
  }
  return Date.now() - Date.parse(row.confirmed_at ?? 0) < GRACE;
}

/** A message sent straight from the system of the firm when somebody signs out or loses the account there. */
export async function backLogout(provider: Provider, token: string): Promise<boolean> {
  const claims = await readToken(token, provider, await setupOf(provider));
  if (
    !claims.sub ||
    claims.nonce !== undefined ||
    !claims.jti ||
    !claims.events?.['http://schemas.openid.net/event/backchannel-logout'] ||
    Number(claims.iat) < Date.now() / 1000 - 600
  )
    return false;
  if (!(await putMark(`jti:${hash(`${provider.id}:${claims.jti}`)}`, 1, 1200))) return false;
  const row = await get('SELECT user_id FROM {identities} WHERE provider = ? AND subject = ?', provider.id, String(claims.sub));
  if (row) await run('DELETE FROM {sessions} WHERE user_id = ? AND provider = ?', row.user_id, provider.id);
  return true;
}
