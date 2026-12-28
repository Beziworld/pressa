import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import type { SAML as Saml } from '@node-saml/node-saml';
import { accountOf, putMark, readMark, takeMark, type Person, type Provider } from './company.ts';
import { now } from './db.ts';
import { siteUrl } from './render.ts';
import type { User } from './users.ts';

/** Signing in over SAML 2.0. Signatures of XML are checked by a library made for that, and only an answer to a question asked from this site is accepted. */
const LIFE = 600;
const hash = (text: string): string => createHash('sha256').update(text).digest('base64url');
export const entityOf = (id: string): string => siteUrl(`/pressa/sso/${id}/metadata`);
export const acsOf = (id: string): string => siteUrl(`/pressa/sso/${id}/acs`);

/** The certificate in one form, whether it was pasted with its frame or as bare letters. */
export function readCertificate(text: string): string {
  const body = text.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');
  try {
    return new X509Certificate(Buffer.from(body, 'base64')).toString();
  } catch {
    throw new Error('Certyfikat jest nieprawidłowy. Wklej go w całości, w formacie PEM albo Base64.');
  }
}
export const certificateEnds = (text: string): string => new Date(new X509Certificate(text).validTo).toISOString();

async function samlFor(provider: Provider, fresh = false): Promise<Saml> {
  const { SAML, ValidateInResponseTo } = await import('@node-saml/node-saml');
  const mark = (key: string): string => `saml:${hash(`${provider.id}:${key}`)}`;
  return new SAML({
    callbackUrl: acsOf(provider.id),
    entryPoint: provider.issuer,
    issuer: entityOf(provider.id),
    audience: entityOf(provider.id),
    idpCert: provider.cert,
    ...(provider.idp ? { idpIssuer: provider.idp } : {}),
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: false,
    validateInResponseTo: ValidateInResponseTo.always,
    requestIdExpirationPeriodMs: LIFE * 1000,
    rejectReplayedAssertions: true,
    acceptedClockSkewMs: 120_000,
    forceAuthn: fresh,
    identifierFormat: null,
    disableRequestedAuthnContext: true,
    cacheProvider: {
      saveAsync: async (key, value) => {
        await putMark(mark(key), value, LIFE);
        return { value, createdAt: Date.now() };
      },
      getAsync: (key) => readMark<string>(mark(key)),
      removeAsync: async (key) => (key ? takeMark<string>(mark(key)) : null),
      consumeAsync: (key) => takeMark<string>(mark(key)),
      saveIfAbsentAsync: (key, value, until) => putMark(mark(`seen:${key}`), value, Math.max(1, Math.ceil((until - Date.now()) / 1000))),
    },
  });
}
interface Waiting {
  provider: string;
  next: string;
}
export async function beginSaml(provider: Provider, next: string, fresh = false): Promise<{ url: string; state: string }> {
  const state = randomBytes(24).toString('base64url');
  await putMark(`relay:${hash(state)}`, { provider: provider.id, next } satisfies Waiting, LIFE);
  return { url: await (await samlFor(provider, fresh)).getAuthorizeUrlAsync(state, {}), state };
}
const NAMES = {
  email: [
    'email',
    'mail',
    'emailaddress',
    'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress',
    'urn:oid:0.9.2342.19200300.100.1.3',
  ],
  name: [
    'displayname',
    'name',
    'cn',
    'http://schemas.microsoft.com/identity/claims/displayname',
    'urn:oid:2.16.840.1.113730.3.1.241',
    'urn:oid:2.5.4.3',
  ],
  groups: [
    'groups',
    'memberof',
    'http://schemas.microsoft.com/ws/2008/06/identity/claims/groups',
    'http://schemas.xmlsoap.org/claims/group',
    'http://schemas.microsoft.com/ws/2008/06/identity/claims/role',
  ],
};
/**
 * Takes the answer of the firm. The browser sends it from another site, without the cookies of
 * this one, so the person waits under a new mark until their own browser comes for it.
 */
export async function receiveSaml(provider: Provider, form: Record<string, string>): Promise<string> {
  const { profile, loggedOut } = await (
    await samlFor(provider)
  )
    .validatePostResponseAsync({ SAMLResponse: form.SAMLResponse ?? '', RelayState: form.RelayState ?? '' })
    .catch((error) => {
      console.error('[sso]', provider.id, (error as Error).message);
      throw new Error('Odpowiedź systemu firmowego jest nieprawidłowa. Zaloguj się jeszcze raz.');
    });
  if (!profile || loggedOut) throw new Error('Odpowiedź systemu firmowego jest nieprawidłowa. Zaloguj się jeszcze raz.');
  const values = new Map(
    Object.entries((profile.attributes ?? {}) as Record<string, unknown>).map(([name, value]) => [
      name.toLowerCase(),
      [value ?? []].flat().map(String),
    ]),
  );
  const find = (names: string[]): string[] => names.map((name) => values.get(name.toLowerCase())).find((value) => value?.length) ?? [];
  const email = find(NAMES.email)[0] ?? (/^[^\s@]+@[^\s@]+$/.test(profile.nameID) ? profile.nameID : '');
  // A name made for one visit says nothing the next time.
  const subject = /transient/.test(profile.nameIDFormat ?? '') ? email.toLowerCase() : profile.nameID;
  const person: Person = {
    subject,
    email,
    name: find(NAMES.name)[0] ?? '',
    groups: find(provider.groups_field ? [provider.groups_field] : NAMES.groups),
  };
  const ticket = randomBytes(32).toString('base64url');
  await putMark(`ticket:${hash(ticket)}`, { provider: provider.id, person, state: hash(form.RelayState ?? ''), at: now() }, 120);
  return ticket;
}
export async function finishSaml(provider: Provider, ticket: string, cookie: string | undefined): Promise<{ user: User; next: string }> {
  const found = await takeMark<{ provider: string; person: Person; state: string }>(`ticket:${hash(ticket)}`);
  const waiting = found && cookie && hash(cookie) === found.state ? await takeMark<Waiting>(`relay:${found.state}`) : null;
  if (!found || !waiting || found.provider !== provider.id || waiting.provider !== provider.id)
    throw new Error('Logowanie trwało zbyt długo albo zaczęło się w innej przeglądarce. Spróbuj jeszcze raz.');
  return { user: await accountOf(provider, found.person), next: waiting.next };
}
export const samlMetadata = async (provider: Provider): Promise<string> => (await samlFor(provider)).generateServiceProviderMetadata(null);
