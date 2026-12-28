import { createHash, createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inflateRawSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignedXml } from 'xml-crypto';
import { checkActivity, exportActivity, pruneActivity, record, sendActivity } from '../src/core/activity.ts';
import { accountOf, isCompanyOnly, isTrusted, roleFor, type Provider } from '../src/core/company.ts';
import { all, get, run } from '../src/core/db.ts';
import { backLogout, beginOidc, finishOidc, forgetSetups } from '../src/core/oidc.ts';
import { encrypt, setOption } from '../src/core/options.ts';
import { beginSaml, finishSaml, receiveSaml, samlMetadata } from '../src/core/saml.ts';
import { answerScim, isScimKey, newScimToken } from '../src/core/scim.ts';
import { createToken, tokenUser } from '../src/core/tokens.ts';
import { isRequired } from '../src/core/two-factor.ts';
import {
  authenticate,
  createReset,
  disableUser,
  enableUser,
  findUser,
  isPasswordOld,
  saveUser,
  sessionUser,
  startSession,
  type User,
} from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

const pair = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
/** The public key stands in for a certificate, whose other parts play no role in the check of a signature. */
const [{ privateKey: KEY, publicKey: CERT }, { privateKey: OTHER }] = [pair(), pair()];

let boss: User;
const base = (more: Partial<Provider>): Provider => ({
  id: 'firm',
  label: 'Firma',
  kind: 'oidc',
  on: true,
  issuer: '',
  tenant: '',
  client: 'app',
  secret: encrypt('tajne'),
  idp: '',
  cert: '',
  domains: 'firma.pl, firma.com',
  create: true,
  role: 'author',
  groups: 'Redakcja = editor\nIT = administrator',
  groups_field: '',
  ...more,
});
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
  forgetSetups();
});
afterEach(() => {
  vi.useRealTimers();
});
const later = (minutes: number): void => {
  vi.useFakeTimers({ now: Date.now() + minutes * 6e4, toFake: ['Date'] });
};

describe('accounts of a firm', () => {
  it('are trusted by the domain and get a role from the first group that fits', () => {
    expect([
      isTrusted('a@Firma.pl', 'firma.pl'),
      isTrusted('a@x.firma.pl', 'firma.pl'),
      isTrusted('a@firma.pl@evil.com', 'firma.pl'),
      isTrusted('a@evil.com', '@firma.pl'),
    ]).toEqual([true, false, false, false]);
    expect([
      roleFor(['x', 'it'], 'Redakcja = editor\nIT = administrator'),
      roleFor(['a=b'], 'a=b = author'),
      roleFor(['x'], 'x = nobody'),
    ]).toEqual(['administrator', 'author', undefined]);
  });
  it('are made or joined, and never for a stranger', async () => {
    const firm = base({});
    const made = await accountOf(firm, { subject: '1', email: 'Ola.Żak@firma.pl', name: 'Ola', groups: ['redakcja'] });
    expect([made.role, made.email, made.external]).toEqual(['editor', 'ola.żak@firma.pl', 0]);
    // The address may change; the person is known by the number.
    expect((await accountOf(firm, { subject: '1', email: 'inna@evil.com', name: 'x', groups: [] })).id).toBe(made.id);
    await expect(accountOf(firm, { subject: '2', email: 'x@evil.com', name: 'x', groups: [] })).rejects.toThrow('nie należy');
    const old = await account('jan', 'author');
    await run('UPDATE {users} SET email = ? WHERE id = ?', 'jan@firma.pl', old.id);
    expect((await accountOf(firm, { subject: '3', email: 'JAN@firma.pl', name: 'Jan', groups: [] })).id).toBe(old.id);
    await expect(accountOf(base({ create: false }), { subject: '4', email: 'nowy@firma.pl', name: '', groups: [] })).rejects.toThrow(
      'Nie masz tu jeszcze konta',
    );
    await disableUser(old.id);
    await expect(accountOf(firm, { subject: '3', email: 'jan@firma.pl', name: 'Jan', groups: [] })).rejects.toThrow('wyłączone');
  });
  it('lose everything when switched off, apart from what they wrote', async () => {
    const ola = await account('ola', 'administrator');
    const [session, key] = [await startSession(ola.id), await createToken(ola, 'k', true, 0)];
    expect([(await sessionUser(session))?.id, (await tokenUser(`Bearer ${key}`))?.user.id]).toEqual([ola.id, ola.id]);
    await disableUser(ola.id);
    expect([
      await sessionUser(session),
      await tokenUser(`Bearer ${key}`),
      await createReset('ola'),
      (await findUser(ola.id))!.name,
    ]).toEqual([null, null, null, ola.name]);
    await expect(disableUser(boss.id)).rejects.toThrow('ostatni administrator');
    expect(await authenticate('ola', 'whatever')).toBeNull();
    await enableUser(ola.id);
    expect((await createReset('ola'))?.user.id).toBe(ola.id);
  });
});

it('keeps rules of passwords and sessions for each role', async () => {
  const jan = await account('jan', 'editor');
  await setOption('role_rules', [{ role: 'editor', length: 16, age: 30, hours: 8, idle: 30 }]);
  await expect(
    saveUser({ login: 'jan', email: jan.email, name: 'Jan', role: 'editor', password: 'Krótkie-Haslo7' }, jan.id),
  ).rejects.toThrow('16');
  await saveUser({ login: 'jan', email: jan.email, name: 'Jan', role: 'editor', password: 'Zupełnie-Inne-Długie-7' }, jan.id);
  const [first, second, other] = [await startSession(jan.id, 30), await startSession(jan.id, 30), await startSession(boss.id, 30)];
  later(20);
  expect((await sessionUser(first))?.id).toBe(jan.id);
  later(15);
  // The first was used a while ago and the second has been idle for too long.
  expect([(await sessionUser(first))?.id, await sessionUser(second)]).toEqual([jan.id, null]);
  for (let turn = 0; turn < 24; turn++) {
    later(20);
    await sessionUser(first);
  }
  expect([await sessionUser(first), (await sessionUser(other))?.id]).toEqual([null, boss.id]);
  expect([await isPasswordOld(jan), await isPasswordOld(boss)]).toEqual([false, false]);
  later(31 * 1440);
  expect([await isPasswordOld(jan), await isPasswordOld(boss)]).toEqual([true, false]);
});

describe('OpenID Connect', () => {
  let server: Server;
  let issuer = '';
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  let claims: Record<string, unknown> = {};
  let signer: KeyObject = privateKey;
  let refresh = 200;
  let seen: URLSearchParams[] = [];
  const jwt = (data: object, key = signer): string => {
    const head = `${Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url')}.${Buffer.from(JSON.stringify(data)).toString('base64url')}`;
    return `${head}.${createSign('sha256').update(head).sign(key, 'base64url')}`;
  };
  const time = (): number => Math.floor(Date.now() / 1000);
  beforeAll(async () => {
    server = createServer(async (request, response) => {
      let body = '';
      for await (const part of request) body += part;
      const send = (data: unknown, status = 200): void =>
        void response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
      if (request.url === '/.well-known/openid-configuration')
        return send({
          issuer,
          authorization_endpoint: `${issuer}/auth`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/keys`,
          scopes_supported: ['openid', 'offline_access'],
        });
      if (request.url === '/keys') return send({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig' }] });
      const params = new URLSearchParams(body);
      seen.push(params);
      if (params.get('grant_type') === 'refresh_token')
        return refresh === 200 ? send({ refresh_token: 'r2' }) : send({ error: 'invalid_grant' }, refresh);
      return send({ id_token: jwt(claims), refresh_token: 'r1' });
    });
    await new Promise<void>((done) => {
      server.listen(0, '127.0.0.1', done);
    });
    issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
  });
  beforeEach(async () => {
    signer = privateKey;
    refresh = 200;
    seen = [];
    await setOption('sso_providers', [base({ issuer })]);
  });
  const start = async (more: Record<string, unknown> = {}) => {
    const { url, state } = await beginOidc(base({ issuer }), '/admin/x');
    const asked = new URL(url).searchParams;
    claims = {
      iss: issuer,
      aud: 'app',
      sub: 's1',
      email: 'ola@firma.pl',
      email_verified: true,
      name: 'Ola',
      groups: ['Redakcja'],
      nonce: asked.get('nonce'),
      iat: time(),
      exp: time() + 300,
      ...more,
    };
    return { asked, state, back: (cookie = state) => finishOidc(base({ issuer }), new URLSearchParams({ code: 'c', state }), cookie) };
  };
  it('signs a person in, once, in the browser that began', async () => {
    const { asked, back, state } = await start();
    await expect(back('other')).rejects.toThrow('innej przeglądarce');
    const { user, next } = await back();
    expect([user.role, user.email, next]).toEqual(['editor', 'ola@firma.pl', '/admin/x']);
    expect(createHash('sha256').update(seen[0].get('code_verifier')!).digest('base64url')).toBe(asked.get('code_challenge'));
    await expect(back(state)).rejects.toThrow();
    expect(JSON.stringify(await all('SELECT * FROM {identities}'))).not.toContain('"r1"');
  });
  it('refuses tokens that are forged, old, or meant for somebody else', async () => {
    for (const wrong of [
      { nonce: 'x' },
      { aud: 'other' },
      { iss: 'https://evil.example' },
      { exp: time() - 600 },
      { iat: time() + 600 },
      { aud: ['app', 'other'] },
    ])
      await expect((await start(wrong)).back(), JSON.stringify(wrong)).rejects.toThrow('nieprawidłowa');
    await expect((await start({ email_verified: false })).back()).rejects.toThrow('nie potwierdził');
    await expect((await start({ email: 'ola@evil.com' })).back()).rejects.toThrow('nie należy');
    signer = stranger;
    await expect((await start()).back()).rejects.toThrow('nieprawidłowa');
    expect(await all('SELECT * FROM {identities}')).toEqual([]);
  });
  it('ends the session within a minute of the account being switched off in the firm', async () => {
    const { user } = await (await start()).back();
    const token = await startSession(user.id, 1, undefined, 'firm');
    expect((await sessionUser(token))?.id).toBe(user.id);
    const before = seen.length;
    later(1);
    await Promise.all([sessionUser(token), sessionUser(token), sessionUser(token)]);
    expect(seen.length - before).toBe(1);
    expect(seen.at(-1)!.get('refresh_token')).toBe('r1');
    later(1);
    refresh = 400;
    expect(await sessionUser(token)).toBeNull();
    expect(await all('SELECT * FROM {sessions} WHERE user_id = ?', user.id)).toEqual([]);
  });
  it('waits a quarter of an hour for a system that does not answer', async () => {
    const { user } = await (await start()).back();
    const token = await startSession(user.id, 1, undefined, 'firm');
    refresh = 503;
    later(5);
    expect((await sessionUser(token))?.id).toBe(user.id);
    later(16);
    expect(await sessionUser(token)).toBeNull();
    refresh = 200;
    later(2);
    expect((await sessionUser(token))?.id).toBe(user.id);
    await setOption('sso_providers', []);
    expect(await sessionUser(token)).toBeNull();
  });
  it('asks for a new sign-in before an operation that changes a lot', async () => {
    const { url, state } = await beginOidc(base({ issuer }), '/admin', true);
    const asked = new URL(url).searchParams;
    expect(asked.get('prompt')).toBe('login');
    claims = {
      iss: issuer,
      aud: 'app',
      sub: 's1',
      email: 'ola@firma.pl',
      nonce: asked.get('nonce'),
      iat: time(),
      exp: time() + 300,
      auth_time: time() - 3600,
    };
    await expect(finishOidc(base({ issuer }), new URLSearchParams({ code: 'c', state }), state)).rejects.toThrow('ponowne logowanie');
  });
  it('takes a message about signing out, once', async () => {
    const { user } = await (await start()).back();
    const token = await startSession(user.id, 1, undefined, 'firm');
    const own = await startSession(user.id);
    const notice = {
      iss: issuer,
      aud: 'app',
      sub: 's1',
      iat: time(),
      jti: 'j1',
      events: { 'http://schemas.openid.net/event/backchannel-logout': {} },
    };
    expect(await backLogout(base({ issuer }), jwt({ ...notice, nonce: 'x' }))).toBe(false);
    await expect(backLogout(base({ issuer }), jwt(notice, stranger))).rejects.toThrow();
    expect([await backLogout(base({ issuer }), jwt(notice)), await backLogout(base({ issuer }), jwt(notice))]).toEqual([true, false]);
    expect([await sessionUser(token), (await sessionUser(own))?.id]).toEqual([null, user.id]);
  });
  it('can take the place of passwords, except for administrators', async () => {
    const { user } = await (await start()).back();
    await setOption('two_factor_roles', ['editor', 'administrator']);
    const known = (await findUser(user.id))!;
    expect([isCompanyOnly(known), isRequired(known)]).toEqual([false, true]);
    await setOption('sso_only', true);
    expect([
      isCompanyOnly(known),
      isRequired(known),
      isCompanyOnly({ ...known, role: 'administrator' }),
      isRequired({ ...known, role: 'administrator' }),
    ]).toEqual([true, false, false, true]);
  });
});

describe('SAML', () => {
  const firm = (): Provider => base({ kind: 'saml', issuer: 'https://idp.firma.pl/sso', idp: 'https://idp.firma.pl', cert: CERT });
  const answerOf = (
    request: string,
    {
      email = 'ola@firma.pl',
      key = KEY,
      audience = 'http://localhost:4321/pressa/sso/firm/metadata',
      twist = (xml: string) => xml,
      sign = true,
      id = 'a1',
    } = {},
  ): string => {
    const at = (shift: number): string => new Date(Date.now() + shift).toISOString();
    const assertion = `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_${id}" Version="2.0" IssueInstant="${at(0)}"><saml:Issuer>https://idp.firma.pl</saml:Issuer><saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">u-1</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${at(300_000)}" Recipient="http://localhost:4321/pressa/sso/firm/acs" InResponseTo="${request}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${at(-5000)}" NotOnOrAfter="${at(300_000)}"><saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="${at(0)}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement><saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>${email}</saml:AttributeValue></saml:Attribute><saml:Attribute Name="displayName"><saml:AttributeValue>Ola</saml:AttributeValue></saml:Attribute><saml:Attribute Name="groups"><saml:AttributeValue>IT</saml:AttributeValue><saml:AttributeValue>Redakcja</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion>`;
    const whole = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_r${id}" Version="2.0" IssueInstant="${at(0)}" Destination="http://localhost:4321/pressa/sso/firm/acs" InResponseTo="${request}"><saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">https://idp.firma.pl</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>${assertion}</samlp:Response>`;
    if (!sign) return Buffer.from(whole).toString('base64');
    const signature = new SignedXml({
      privateKey: key,
      signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
      canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#',
    });
    signature.addReference({
      xpath: "//*[local-name(.)='Assertion']",
      digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
      transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'],
    });
    signature.computeSignature(whole, {
      location: { reference: "//*[local-name(.)='Assertion']/*[local-name(.)='Issuer']", action: 'after' },
    });
    return Buffer.from(twist(signature.getSignedXml())).toString('base64');
  };
  const start = async () => {
    const { url, state } = await beginSaml(firm(), '/admin');
    const asked = inflateRawSync(Buffer.from(new URL(url).searchParams.get('SAMLRequest')!, 'base64')).toString();
    return { state, request: /ID="([^"]+)"/.exec(asked)![1] };
  };
  const receive = (state: string, SAMLResponse: string): Promise<string> => receiveSaml(firm(), { SAMLResponse, RelayState: state });
  it('signs a person in from a signed answer to a question of this site', async () => {
    const { state, request } = await start();
    const answer = answerOf(request);
    const ticket = await receive(state, answer);
    await expect(finishSaml(firm(), ticket, 'other')).rejects.toThrow('innej przeglądarce');
    const again = await start();
    const second = await receive(again.state, answerOf(again.request, { id: 'a2' }));
    const { user } = await finishSaml(firm(), second, again.state);
    // Groups are read in the order of the map, and the first line is the one of editors.
    expect([user.email, user.name, user.role]).toEqual(['ola@firma.pl', 'Ola', 'editor']);
    await expect(receive(state, answer)).rejects.toThrow('nieprawidłowa');
    expect(await samlMetadata(firm())).toContain('/pressa/sso/firm/acs');
  });
  it('refuses answers that are unsigned, changed, made with another key or not asked for', async () => {
    const wrong = async (options: Parameters<typeof answerOf>[1], request?: string): Promise<void> => {
      const begun = await start();
      await expect(
        receive(begun.state, answerOf(request ?? begun.request, { ...options, id: Math.random().toString(36).slice(2) })),
      ).rejects.toThrow('nieprawidłowa');
    };
    await wrong({ sign: false });
    await wrong({ twist: (xml) => xml.replace('ola@firma.pl', 'szef@firma.pl') });
    await wrong({ key: OTHER });
    await wrong({ audience: 'https://other.example' });
    await wrong({}, '_never-asked');
    // An unsigned copy placed before the signed one, the classic way around a signature.
    await wrong({
      twist: (xml) =>
        xml.replace(
          '<saml:Assertion',
          `${/<saml:Assertion[\s\S]*<\/saml:Assertion>/
            .exec(xml)![0]
            .replace(/<Signature[\s\S]*<\/Signature>/, '')
            .replace('ola@firma.pl', 'szef@firma.pl')
            .replace(/ID="_/, 'ID="_z')}<saml:Assertion`,
        ),
    });
    expect(await all('SELECT * FROM {identities}')).toEqual([]);
  });
});

describe('SCIM', () => {
  const ask = async (method: string, path: string, body?: unknown): Promise<any> => {
    const url = new URL(`http://x/${path}`);
    return answerScim(method, url.pathname, url, body).catch((error) => ({ status: error.status, error: error.message, kind: error.kind }));
  };
  beforeEach(async () => {
    await setOption('scim_domains', 'firma.pl');
    await setOption('scim_groups', 'Redakcja = editor');
    await setOption('scim_role', 'author');
  });
  it('opens only with its key', async () => {
    expect(isScimKey('Bearer x')).toBe(false);
    const key = await newScimToken();
    expect([isScimKey(`Bearer ${key}`), isScimKey(null), isScimKey('Bearer '), isScimKey(key)]).toEqual([true, false, false, false]);
    await setOption('scim_token', '');
    expect(isScimKey('Bearer ')).toBe(false);
  });
  it('makes, finds, changes and switches off accounts the way Entra and Okta ask', async () => {
    const made = await ask('POST', 'Users', {
      userName: 'ola@firma.pl',
      externalId: 'e-1',
      active: true,
      name: { givenName: 'Ola', familyName: 'Żak' },
      emails: [{ primary: true, value: 'ola@firma.pl' }],
    });
    expect(made).toMatchObject({
      status: 201,
      data: { userName: 'ola@firma.pl', externalId: 'e-1', active: true, displayName: 'Ola Żak' },
    });
    const { id } = made.data;
    expect((await findUser(Number(id)))!.role).toBe('author');
    expect(await ask('POST', 'Users', { userName: 'OLA@firma.pl' })).toMatchObject({ status: 409, kind: 'uniqueness' });
    expect((await ask('GET', 'Users?filter=userName%20eq%20%22OLA%40firma.pl%22')).data).toMatchObject({
      totalResults: 1,
      Resources: [{ id }],
    });
    expect((await ask('GET', 'Users?filter=externalId%20eq%20%22none%22')).data.totalResults).toBe(0);
    const session = await startSession(Number(id));
    expect(
      (
        await ask('PATCH', `Users/${id}`, {
          schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
          Operations: [{ op: 'Replace', path: 'active', value: 'False' }],
        })
      ).data.active,
    ).toBe(false);
    expect(await sessionUser(session)).toBeNull();
    expect(
      (
        await ask('PATCH', `Users/${id}`, {
          Operations: [
            { op: 'replace', value: { active: true, displayName: 'Ola Nowa' } },
            { op: 'add', path: 'emails[type eq "work"].value', value: 'nowa@firma.pl' },
          ],
        })
      ).data,
    ).toMatchObject({ active: true, displayName: 'Ola Nowa', userName: 'nowa@firma.pl' });
    expect((await ask('DELETE', `Users/${id}`)).status).toBe(204);
    expect((await findUser(Number(id)))!.disabled).toBe(1);
  });
  it('does not reach accounts outside of the firm', async () => {
    expect(await ask('GET', `Users/${boss.id}`)).toMatchObject({ status: 404 });
    expect(await ask('PATCH', `Users/${boss.id}`, { Operations: [{ op: 'replace', path: 'active', value: false }] })).toMatchObject({
      status: 404,
    });
    expect(await ask('POST', 'Users', { userName: 'x@evil.com' })).toMatchObject({ status: 400 });
    expect((await ask('GET', 'Users')).data.totalResults).toBe(0);
    const { data } = await ask('POST', 'Users', { userName: 'ola@firma.pl' });
    expect(
      await ask('PATCH', `Users/${data.id}`, { Operations: [{ op: 'replace', path: 'userName', value: 'boss@evil.com' }] }),
    ).toMatchObject({ status: 400 });
  });
  it('gives roles by groups', async () => {
    const [ola, jan] = [
      (await ask('POST', 'Users', { userName: 'ola@firma.pl' })).data.id,
      (await ask('POST', 'Users', { userName: 'jan@firma.pl' })).data.id,
    ];
    const group = (await ask('POST', 'Groups', { displayName: 'Redakcja', members: [{ value: ola }, { value: String(boss.id) }] })).data;
    expect(group.members).toEqual([{ value: ola }]);
    const role = async (id: string): Promise<string> => (await findUser(Number(id)))!.role;
    expect([await role(ola), await role(jan), await role(String(boss.id))]).toEqual(['editor', 'author', 'administrator']);
    await ask('PATCH', `Groups/${group.id}`, {
      Operations: [
        { op: 'Add', path: 'members', value: [{ value: jan }] },
        { op: 'Remove', path: `members[value eq "${ola}"]` },
      ],
    });
    expect([await role(ola), await role(jan)]).toEqual(['author', 'editor']);
    expect(
      (await ask('GET', 'Groups?excludedAttributes=members&filter=displayName%20eq%20%22Redakcja%22')).data.Resources[0].members,
    ).toBeUndefined();
    await ask('DELETE', `Groups/${group.id}`);
    expect(await role(jan)).toBe('author');
    expect([
      (await ask('GET', 'ServiceProviderConfig')).data.patch.supported,
      (await ask('GET', 'Schemas')).data.totalResults,
      (await ask('GET', 'Nothing')).status,
    ]).toEqual([true, 2, 404]);
  });
});

describe('the log', () => {
  const say = (text: string): Promise<void> => record({ id: boss.id, name: 'boss' }, text, '/admin', '1.1.1.1');
  it('shows every change, addition and gap', async () => {
    for (const text of ['a', 'b', 'c', 'd']) await say(text);
    expect(await checkActivity()).toEqual({ ok: true, checked: 4, broken: null });
    const [first, second, third] = await all('SELECT * FROM {activity} ORDER BY id');
    await run('UPDATE {activity} SET text = ? WHERE id = ?', 'x', second.id);
    expect(await checkActivity()).toMatchObject({ ok: false, broken: second.id });
    await run('UPDATE {activity} SET text = ? WHERE id = ?', 'b', second.id);
    expect((await checkActivity()).ok).toBe(true);
    await run('DELETE FROM {activity} WHERE id = ?', third.id);
    expect(await checkActivity()).toMatchObject({ ok: false, broken: third.id + 1 });
    expect(first.seal).toHaveLength(43);
  });
  it('can still be checked after old entries are gone, but not when the newest are', async () => {
    for (const text of ['a', 'b', 'c']) await say(text);
    await checkActivity();
    const rows = await all('SELECT id FROM {activity} ORDER BY id');
    vi.useFakeTimers({ now: Date.now() + 91 * 864e5, toFake: ['Date'] });
    await say('new');
    expect(await pruneActivity()).toBe(3);
    expect(await checkActivity()).toMatchObject({ ok: true, checked: 1 });
    await say('last');
    await checkActivity();
    await run('DELETE FROM {activity} WHERE id = (SELECT m FROM (SELECT MAX(id) AS m FROM {activity}) AS x)');
    expect(await checkActivity()).toMatchObject({ ok: false, broken: 0 });
    expect(rows).toHaveLength(3);
  });
  it('goes out to the system of the firm, whole and once', async () => {
    const got: any[] = [];
    let status = 500;
    const server = createServer(async (request, response) => {
      let body = '';
      for await (const part of request) body += part;
      if (status === 200) got.push(...JSON.parse(body).entries, request.headers['x-pressa-signature']);
      response.writeHead(status).end();
    });
    await new Promise<void>((done) => {
      server.listen(0, '127.0.0.1', done);
    });
    await setOption('activity_url', `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await setOption('activity_secret', encrypt('klucz'));
    await say('jeden');
    await expect(sendActivity()).rejects.toThrow('500');
    status = 200;
    await say('dwa');
    expect([await sendActivity(), await sendActivity()]).toEqual([2, 0]);
    expect([got[0].text, got[1].text, got[2]]).toEqual(['jeden', 'dwa', expect.stringMatching(/^sha256=[0-9a-f]{64}$/)]);
    server.close();
    let lines = '';
    for await (const part of exportActivity()) lines += part;
    expect(
      lines
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line).text),
    ).toEqual(['jeden', 'dwa']);
    expect(await authenticate('boss', 'wrong')).toBeNull();
    expect(await get('SELECT 1 AS found FROM {sso_marks}')).toBeUndefined();
  });
});
