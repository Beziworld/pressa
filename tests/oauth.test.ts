import { createHash, randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all, count, run } from '../src/core/db.ts';
import { setOption } from '../src/core/options.ts';
import { authenticate } from '../src/core/service.ts';
import { tokenUser } from '../src/core/tokens.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

const outside = vi.hoisted(() => ({ page: null as null | { status: number; body: string } }));
vi.mock('../src/core/outside.ts', async (original) => ({
  ...(await original<object>()),
  requestOutside: async () => {
    if (!outside.page) throw new Error('nothing there');
    return { status: outside.page.status, statusText: '', headers: {}, body: Buffer.from(outside.page.body) };
  },
}));
const { allow, exchange, findClient, isRedirect, knowsRedirect, pruneOauth, readQuestion, registerClient, revoke, serverMetadata } =
  await import('../src/core/oauth.ts');

let boss: User;
const verifier = randomBytes(40).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const BACK = 'https://app.example/back';
const form = (values: Record<string, string>) => new URLSearchParams(values);
const bearer = (key: string) => tokenUser(`Bearer ${key}`);
const register = async (redirect = BACK, from = '10.0.0.1') =>
  (await registerClient({ client_name: 'Helper', redirect_uris: [redirect] }, from)).client_id as string;
const ask = (client: string, more: Record<string, string> = {}) =>
  readQuestion(
    form({
      client_id: client,
      redirect_uri: BACK,
      response_type: 'code',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'x y',
      ...more,
    }),
  );
async function codeFor(client: string, level = 'draft', areas: string[] = []) {
  const question = await ask(client);
  if ('back' in question) throw new Error(question.back);
  const url = new URL(await allow(boss, question, level, areas));
  expect(url.searchParams.get('state')).toBe('x y');
  expect(url.searchParams.get('iss')).toBe(serverMetadata().issuer);
  return url.searchParams.get('code')!;
}
const trade = (client: string, code: string, more: Record<string, string> = {}) =>
  exchange(form({ grant_type: 'authorization_code', client_id: client, redirect_uri: BACK, code, code_verifier: verifier, ...more }));

beforeAll(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
  await setOption('site_url', 'https://site.example');
});

describe('addresses to go back to', () => {
  it('accepts sites, programs on the same computer and applications, and nothing that runs a script', () => {
    for (const good of [BACK, 'http://127.0.0.1:3000/cb', 'http://localhost/cb', 'cursor://back/here'])
      expect(isRedirect(good), good).toBe(true);
    for (const bad of [
      'http://app.example/back',
      'javascript:alert(1)',
      'data:text/html,x',
      `${BACK}#part`,
      'https://a@app.example/',
      `${BACK}; script-src *`,
      'back',
      7,
    ])
      expect(isRedirect(bad), String(bad)).toBe(false);
  });
  it('compares them whole, apart from the port of the same computer', () => {
    const client = { id: 'a', name: 'a', host: '', redirects: [BACK, 'http://127.0.0.1:1/cb'] };
    expect(knowsRedirect(client, 'http://127.0.0.1:5123/cb')).toBe(true);
    expect(knowsRedirect(client, 'http://127.0.0.1:5123/other')).toBe(false);
    expect(knowsRedirect(client, `${BACK}/more`)).toBe(false);
    expect(knowsRedirect(client, `${BACK}?a=1`)).toBe(false);
  });
});

describe('applications', () => {
  it('takes one that describes itself under its own address', async () => {
    const id = 'https://app.example/client.json';
    outside.page = { status: 200, body: JSON.stringify({ client_id: id, client_name: 'App\u202e', redirect_uris: [BACK] }) };
    expect(await findClient(id)).toMatchObject({ name: 'App', host: 'app.example' });
    outside.page = { status: 200, body: JSON.stringify({ client_id: 'https://bank.example/x', redirect_uris: [BACK] }) };
    await expect(findClient('https://app.example/other.json')).rejects.toMatchObject({ code: 'invalid_client' });
    outside.page = { status: 302, body: '' };
    await expect(findClient('https://app.example/third.json')).rejects.toMatchObject({ code: 'invalid_client' });
    // Known for an hour, so the other server need not be up at every step.
    outside.page = null;
    expect((await findClient(id)).name).toBe('App');
  });
  it('limits how many one address may register', async () => {
    for (let index = 0; index < 20; index++) await register(BACK, '10.9.9.9');
    await expect(register(BACK, '10.9.9.9')).rejects.toMatchObject({ status: 429 });
    await expect(register(BACK, '10.9.9.8')).resolves.toMatch(/^app-/);
    await expect(registerClient({ redirect_uris: ['http://evil.example/'] }, 'x')).rejects.toMatchObject({ code: 'invalid_redirect_uri' });
  });
});

describe('letting an application in', () => {
  it('shows a wrong address here and sends other faults back', async () => {
    const client = await register();
    await expect(ask(client, { redirect_uri: 'https://evil.example/' })).rejects.toMatchObject({ code: 'invalid_redirect_uri' });
    await expect(ask('app-nobody')).rejects.toMatchObject({ code: 'invalid_client' });
    for (const [more, error] of [
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ resource: 'https://other.example/api/mcp' }, 'invalid_target'],
    ] as const) {
      const answer = await ask(client, more);
      expect('back' in answer && new URL(answer.back).searchParams.get('error')).toBe(error);
    }
    expect(await ask(client, { scope: 'read' })).toMatchObject({ asked: 'read' });
    expect(await ask(client)).toMatchObject({ asked: 'draft' });
  });
  it('gives a key of the chosen reach that works only for assistants', async () => {
    const client = await register();
    const answer = await trade(client, await codeFor(client, 'draft', ['content', 'media']), { resource: 'https://site.example/api/mcp' });
    expect(answer).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'draft' });
    expect(await bearer(answer.access_token)).toMatchObject({ writes: true, drafts: true, areas: ['content', 'media'], client });
    const request = new Request('https://site.example/', { headers: { authorization: `Bearer ${answer.access_token}` } });
    await expect(authenticate(request, '', 'REST')).rejects.toMatchObject({ status: 401 });
    expect((await authenticate(request, '', 'MCP', 'use_mcp')).user?.id).toBe(boss.id);
    const kept = JSON.stringify(await all('SELECT * FROM {api_tokens}'));
    expect(kept).not.toContain(answer.access_token);
    expect(kept).not.toContain(answer.refresh_token);
  });
  it('refuses a code with another secret, application or address, and one used before', async () => {
    const client = await register();
    const other = await register();
    for (const more of [{ code_verifier: 'a'.repeat(43) }, { client_id: other }, { redirect_uri: 'https://app.example/x' }] as Record<
      string,
      string
    >[]) {
      const code = await codeFor(client);
      await expect(trade(client, code, more)).rejects.toMatchObject({ code: 'invalid_grant' });
      await expect(trade(client, code)).rejects.toMatchObject({ code: 'invalid_grant' });
    }
    const code = await codeFor(client);
    const answer = await trade(client, code);
    expect(await bearer(answer.access_token)).not.toBeNull();
    await expect(trade(client, code)).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(await bearer(answer.access_token)).toBeNull();
    const late = await codeFor(client);
    await run("UPDATE {plugin_records} SET created_at = '2020-01-01T00:00:00.000Z' WHERE kind = 'oauth-code'");
    await expect(trade(client, late)).rejects.toMatchObject({ code: 'invalid_grant' });
  });
  it('renews keys and closes the door when an old one comes back', async () => {
    const client = await register();
    const first = await trade(client, await codeFor(client, 'write'));
    const renew = (key: string, who = client) => exchange(form({ grant_type: 'refresh_token', client_id: who, refresh_token: key }));
    await expect(renew(first.refresh_token, await register())).rejects.toMatchObject({ code: 'invalid_grant' });
    const second = await renew(first.refresh_token);
    expect(second.scope).toBe('write');
    expect(await bearer(first.access_token)).toBeNull();
    // An answer lost on the way.
    const third = await renew(first.refresh_token);
    expect(await bearer(third.access_token)).not.toBeNull();
    await run('UPDATE {api_tokens} SET expires_at = ? WHERE client = ?', new Date(Date.now() + 30 * 6e4).toISOString(), client);
    await expect(renew(first.refresh_token)).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(await bearer(third.access_token)).toBeNull();
    await expect(renew(third.refresh_token)).rejects.toMatchObject({ code: 'invalid_grant' });
  });
  it('takes a key back and forgets what nobody uses', async () => {
    const client = await register();
    const answer = await trade(client, await codeFor(client));
    await revoke(form({ client_id: 'app-other', token: answer.access_token }));
    expect(await bearer(answer.access_token)).not.toBeNull();
    await run("UPDATE {plugin_records} SET created_at = '2020-01-01T00:00:00.000Z' WHERE kind LIKE 'oauth-%'");
    await pruneOauth();
    expect((await findClient(client)).name).toBe('Helper');
    await revoke(form({ client_id: client, token: answer.refresh_token }));
    expect(await bearer(answer.access_token)).toBeNull();
    await pruneOauth();
    await expect(findClient(client)).rejects.toMatchObject({ code: 'invalid_client' });
    expect(await count("SELECT COUNT(*) FROM {plugin_records} WHERE kind LIKE 'oauth-%'")).toBeLessThan(60);
  });
  it('stops with the account', async () => {
    const client = await register();
    const answer = await trade(client, await codeFor(client));
    await setOption('two_factor_roles', ['administrator']);
    expect(await bearer(answer.access_token)).toBeNull();
    await expect(
      exchange(form({ grant_type: 'refresh_token', client_id: client, refresh_token: answer.refresh_token })),
    ).rejects.toMatchObject({ code: 'invalid_grant' });
    await setOption('two_factor_roles', []);
  });
});
