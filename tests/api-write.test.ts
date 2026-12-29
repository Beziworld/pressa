import { beforeAll, describe, expect, it } from 'vitest';
import { answer, serveCall } from '../src/core/mcp.ts';
import { runGraphql } from '../src/core/graphql.ts';
import { option } from '../src/core/options.ts';
import { findPost, findTerm, savePost } from '../src/core/posts.ts';
import { createEntry, deleteEntry, suggestChange, updateEntry, type Access } from '../src/core/service.ts';
import {
  changeComment,
  createMenu,
  createTerm,
  listDiscussion,
  listMenus,
  navigation,
  removeMenu,
  removeTerm,
  updateMenu,
  updateTerm,
  writeComment,
} from '../src/core/service-site.ts';
import { listAssistant, undoAssistant } from '../src/core/undo.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
let author: User;
let post: number;
const as = (user: User | null, more: Partial<Access> = {}): Access => ({ user, writes: true, via: 'REST', address: '127.0.0.1', ...more });
const refusal = (status: number) => expect.objectContaining({ status });
beforeAll(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
  author = await account('author', 'author');
  post = (await savePost({ type: 'post', title: 'Public', status: 'publish', content: '<p>Text</p>' }, undefined, boss.id)).id;
});

describe('categories, menus and comments in the API', () => {
  it('changes only the given properties of a term and guards the tree', async () => {
    const top = await createTerm(as(boss), 'category', { name: 'Top', description: 'About' });
    const leaf = await createTerm(as(boss), 'category', { name: 'Leaf', parent: top.id });
    await updateTerm(as(boss), 'category', top.id, { name: 'Peak' });
    expect(await findTerm(top.id)).toMatchObject({ name: 'Peak', description: 'About', slug: 'top' });
    await expect(updateTerm(as(boss), 'category', top.id, { parent: leaf.id })).rejects.toEqual(refusal(422));
    await expect(updateTerm(as(boss), 'post_tag_none', top.id, {})).rejects.toEqual(refusal(404));
    await expect(updateTerm(as(boss), 'tag', top.id, { name: 'x' })).rejects.toEqual(refusal(404));
    await expect(createTerm(as(author), 'category', { name: 'No' })).rejects.toEqual(refusal(403));
    await expect(createTerm(as(null), 'category', { name: 'No' })).rejects.toEqual(refusal(401));
    await removeTerm(as(boss), 'category', leaf.id);
    expect(await findTerm(leaf.id)).toBeUndefined();
  });
  it('edits a menu and shows its finished links to visitors', async () => {
    const menu = await createMenu(as(boss), { name: 'Main', places: ['primary'], items: [{ kind: 'post', ref: post }] });
    expect(menu).toMatchObject({ places: ['primary'], items: [{ kind: 'post', ref: post }] });
    await updateMenu(as(boss), menu.id, {
      items: [
        { kind: 'post', ref: post },
        { kind: 'url', url: 'https://example.com/', label: 'Out', depth: 1 },
      ],
    });
    expect(await navigation(as(null), 'primary')).toMatchObject([{ label: 'Public', children: [{ label: 'Out' }] }]);
    await expect(updateMenu(as(boss), menu.id, { items: [{ kind: 'post', ref: 99999 }] })).rejects.toEqual(refusal(422));
    await expect(updateMenu(as(boss), menu.id, { places: ['attic'] })).rejects.toEqual(refusal(422));
    await expect(navigation(as(null), 'attic')).rejects.toEqual(refusal(404));
    await expect(listMenus(as(null))).rejects.toEqual(refusal(401));
    await expect(listMenus(as(author))).rejects.toEqual(refusal(403));
    await removeMenu(as(boss), menu.id);
    expect(option('menu_locations').primary).toBeUndefined();
  });
  it('reads and moderates comments without giving away addresses', async () => {
    const made = await writeComment(as(boss), { entry: post, content: 'First' });
    const seen = await listDiscussion(as(null), { entry: post });
    expect(seen.items[0]).toMatchObject({ content: 'First', status: 'approved' });
    expect(seen.items[0]).not.toHaveProperty('email');
    expect((await listDiscussion(as(boss), {})).items[0]).toHaveProperty('email');
    await expect(listDiscussion(as(null), {})).rejects.toEqual(refusal(422));
    await expect(listDiscussion(as(null), { entry: post, status: 'spam' })).rejects.toEqual(refusal(401));
    await expect(changeComment(as(author), made.id, { status: 'spam' })).rejects.toEqual(refusal(403));
    await changeComment(as(boss), made.id, { status: 'trash', content: 'Second' });
    expect((await listDiscussion(as(null), { entry: post })).total).toBe(0);
    const draft = await savePost({ type: 'post', title: 'Hidden', status: 'draft' }, undefined, boss.id);
    await expect(listDiscussion(as(null), { entry: draft.id })).rejects.toEqual(refusal(404));
  });
  it('gives the same over GraphQL', async () => {
    const ask = async (text: string, who = as(boss)) => (await runGraphql({ query: text }, who)).result as any;
    const made = await ask('mutation { createTerm(taxonomy: "tag", input: { name: "Red" }) { id name } }');
    expect(made.data.createTerm.name).toBe('Red');
    const svg = Buffer.from('plain words').toString('base64');
    const file = await ask(`mutation { uploadMedia(name: "note.txt", data: "${svg}", title: "Note") { id title } }`);
    expect(file.data?.uploadMedia ?? file.errors[0].message).toBeTruthy();
    expect((await ask('{ menus { id } }', as(null))).errors).toHaveLength(1);
  });
});

describe('reach of a key', () => {
  it('keeps a key for drafts away from what visitors see', async () => {
    const draft = as(boss, { drafts: true });
    const made = await createEntry(draft, 'post', { title: 'Plan', status: 'publish' });
    expect(made.status).toBe('pending');
    await updateEntry(draft, 'post', made.id, { title: 'Plan 2' });
    expect((await findPost(made.id))!.title).toBe('Plan 2');
    expect((await updateEntry(draft, 'post', made.id, { status: 'publish' })).status).toBe('pending');
    await expect(updateEntry(draft, 'post', post, { title: 'No' })).rejects.toEqual(refusal(403));
    await expect(deleteEntry(draft, 'post', post)).rejects.toEqual(refusal(403));
    await expect(suggestChange(draft, 'post', post, { find: 'Text', replace: 'Better' })).resolves.toBeTruthy();
    await expect(createMenu(draft, { name: 'x' })).rejects.toEqual(refusal(403));
    await expect(writeComment(draft, { entry: post, content: 'x' })).rejects.toEqual(refusal(403));
    expect((await findPost(post))!.title).toBe('Public');
  });
  it('keeps a key in its parts of the site', async () => {
    const narrow = as(boss, { areas: ['terms'] });
    await expect(createTerm(narrow, 'tag', { name: 'Blue' })).resolves.toMatchObject({ name: 'Blue' });
    await expect(createEntry(narrow, 'post', { title: 'No' })).rejects.toEqual(refusal(403));
    await expect(listDiscussion(narrow, {})).rejects.toEqual(refusal(403));
    const { result } = (await answer({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, narrow)) as any;
    const names = result.tools.map((tool: any) => tool.name);
    expect(names).toContain('create_term');
    expect(names).not.toContain('create_entry');
  });
  it('offers a key for drafts only the tools it can use', async () => {
    const { result } = (await answer({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, as(boss, { drafts: true }))) as any;
    const names = result.tools.map((tool: any) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['create_entry', 'suggest_change', 'create_term']));
    for (const name of ['update_menu', 'reply_comment', 'update_term', 'trash_media']) expect(names).not.toContain(name);
  });
  it('lets a person take back what an assistant did', async () => {
    const mcp = as(boss, { via: 'MCP' });
    const term = await createTerm(mcp, 'tag', { name: 'Gone' });
    await removeTerm(mcp, 'tag', term.id);
    const [act] = (await listAssistant()).items;
    await undoAssistant(act.id, boss);
    expect(await findTerm(term.id)).toMatchObject({ name: 'Gone' });
  });
});

describe('MCP without a handshake', () => {
  const VERSION = '2026-07-28';
  const NS = 'io.modelcontextprotocol/';
  const send = (
    method: string,
    params: Record<string, unknown> = {},
    change: { meta?: object; headers?: Record<string, string>; id?: null } = {},
  ) =>
    serveCall(
      {
        jsonrpc: '2.0',
        ...(change.id === null ? {} : { id: 7 }),
        method,
        params: { ...params, _meta: { [`${NS}protocolVersion`]: VERSION, [`${NS}clientCapabilities`]: {}, ...change.meta } },
      },
      as(boss, { via: 'MCP' }),
      new Headers({
        'mcp-protocol-version': VERSION,
        'mcp-method': method,
        ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}),
        ...change.headers,
      }),
    ) as Promise<{ status: number; body: any }>;

  it('introduces itself, lists tools and runs them', async () => {
    expect(await send('server/discover')).toMatchObject({
      status: 200,
      body: { id: 7, result: { resultType: 'complete', supportedVersions: [VERSION], capabilities: { tools: {} }, cacheScope: 'private' } },
    });
    const list = await send('tools/list');
    expect(list.body.result.ttlMs).toBeGreaterThan(0);
    expect(list.body.result._meta[`${NS}serverInfo`].name).toBe('pressa');
    expect((await send('tools/call', { name: 'site_info', arguments: {} })).body.result).toMatchObject({
      resultType: 'complete',
      isError: false,
    });
    expect((await send('tools/call', { name: 'get_entry', arguments: { odd: 1 } })).body.result.isError).toBe(true);
    expect(await send('notifications/cancelled', {}, { id: null })).toEqual({ status: 202, body: null });
  });
  it('names each fault as the protocol does', async () => {
    const code = async (work: Promise<{ status: number; body: any }>) => {
      const { status, body } = await work;
      return [status, body.error.code];
    };
    expect(await code(send('ping'))).toEqual([404, -32601]);
    expect(await code(send('tools/call', { name: 'nothing' }))).toEqual([400, -32602]);
    expect(await code(send('tools/list', {}, { headers: { 'mcp-method': 'tools/call' } }))).toEqual([400, -32020]);
    expect(await code(send('tools/call', { name: 'site_info' }, { headers: { 'mcp-name': 'other' } }))).toEqual([400, -32020]);
    expect(await code(send('tools/list', {}, { headers: { 'mcp-protocol-version': '2025-11-25' } }))).toEqual([400, -32020]);
    expect(await code(send('tools/list', {}, { meta: { [`${NS}clientCapabilities`]: undefined } }))).toEqual([400, -32602]);
    const future = await send(
      'tools/list',
      {},
      { meta: { [`${NS}protocolVersion`]: '2030-01-01' }, headers: { 'mcp-protocol-version': '2030-01-01' } },
    );
    expect(future).toMatchObject({ status: 400, body: { error: { code: -32022, data: { requested: '2030-01-01' } } } });
    expect(future.body.error.data.supported).toContain(VERSION);
  });
  it('still serves clients that begin with a handshake', async () => {
    const old = await serveCall(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
      as(boss),
      new Headers(),
    );
    expect(old).toMatchObject({ status: 200, body: { result: { protocolVersion: '2025-11-25' } } });
    expect(
      (await serveCall({ jsonrpc: '2.0', id: 1, method: 'ping' }, as(boss), new Headers({ 'mcp-protocol-version': '2025-11-25' }))).status,
    ).toBe(200);
  });
});
