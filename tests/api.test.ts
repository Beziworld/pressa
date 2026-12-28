import { beforeAll, describe, expect, it } from 'vitest';
import { runGraphql } from '../src/core/graphql.ts';
import { answer, registerTool, removeTools } from '../src/core/mcp.ts';
import { savePost } from '../src/core/posts.ts';
import { saveRole } from '../src/core/roles.ts';
import type { Access } from '../src/core/service.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
let writer: User;
const access = (user: User | null, writes = true): Access => ({ user, writes, via: 'Test', address: '' });
const ask = async (query: string, who = access(null), variables = {}) => runGraphql({ query, variables }, who);
beforeAll(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
  writer = await account('writer', await saveRole('administrator', 'Writer', ['edit.post', 'use_api', 'use_mcp', 'use_mcp_write']));
  await savePost({ type: 'post', status: 'publish', title: 'Open', content: '<p>Text</p>', author_id: admin.id }, undefined, admin.id);
  await savePost({ type: 'post', status: 'draft', title: 'Hidden', content: '', author_id: admin.id }, undefined, admin.id);
  await savePost(
    { type: 'post', status: 'publish', title: 'Locked', content: '<p>Secret</p>', password: 'x', author_id: admin.id },
    undefined,
    admin.id,
  );
});

describe('GraphQL', () => {
  it('reads published content without a key and keeps the rest closed', async () => {
    const { result } = await ask('{ entries(order: asc) { total items { title content source fields author { name } terms { name } } } }');
    expect(result.errors).toBeUndefined();
    expect(JSON.parse(JSON.stringify(result.data)).entries).toMatchObject({
      total: 2,
      items: [
        { title: 'Open', content: '<p>Text</p>', source: null },
        { title: 'Locked', content: null },
      ],
    });
    expect((await ask('{ entries(status: draft) { total } }')).result.errors?.[0].extensions?.status).toBe(403);
    expect((await ask('{ media { total } }')).result.errors?.[0].extensions?.status).toBe(401);
  });
  it('changes content within the role and the key', async () => {
    const create = 'mutation($input: EntryInput!) { createEntry(type: "post", input: $input) { id status title } }';
    const made = await ask(create, access(writer), { input: { title: 'New', status: 'publish' } });
    expect(made.result.data?.createEntry).toMatchObject({ status: 'pending', title: 'New' });
    expect((await ask(create, access(writer, false), { input: { title: 'New' } })).result.errors?.[0].extensions?.status).toBe(403);
    expect((await ask('mutation { deleteEntry(type: "post", id: 1) }', access(writer))).result.errors?.[0].extensions?.status).toBe(403);
    expect((await runGraphql({ query: 'mutation { deleteEntry(type: "post", id: 1) }' }, access(admin), true)).status).toBe(405);
  });
  it('stops when lists multiply the work', async () => {
    const heavy = `{ ${Array.from({ length: 55 }, (_, index) => `a${index}: entries(per_page: 100) { items { content translations { id } } }`).join(' ')} }`;
    expect((await ask(heavy)).result.errors?.[0].extensions?.status).toBe(400);
  });
  it('does not reveal protected text through search', async () => {
    expect(JSON.parse(JSON.stringify((await ask('{ entries(search: "Secret") { total } }')).result.data)).entries.total).toBe(0);
    expect(JSON.parse(JSON.stringify((await ask('{ entries(search: "Locked") { total } }')).result.data)).entries.total).toBe(1);
  });
  it('refuses queries that would overload the site', async () => {
    const nested = (depth: number): string => (depth ? `translations { ${nested(depth - 1)} }` : 'id');
    expect((await ask(`{ entry(id: 1) { ${nested(12)} } }`)).status).toBe(400);
    const doubled = Array.from(
      { length: 12 },
      (_, index) => `fragment f${index} on Entry { ${index ? `...f${index - 1} translations { ...f${index - 1} }` : 'id'} }`,
    ).join(' ');
    expect((await ask(`{ entry(id: 1) { ...f11 } } ${doubled}`)).status).toBe(400);
    expect((await ask(`{ ${Array.from({ length: 200 }, (_, index) => `a${index}: entries { total }`).join(' ')} }`)).status).toBe(400);
    expect((await ask('{ entry(id: 1) { ...a } } fragment a on Entry { ...a }')).status).toBe(400);
    expect(
      (await ask('{ __schema { types { fields { type { ofType { ofType { ofType { name } } } } } } } }')).result.errors,
    ).toBeUndefined();
  });
});

describe('MCP', () => {
  const send = async (method: string, params: object, who: Access) => (await answer({ jsonrpc: '2.0', id: 1, method, params }, who)) as any;
  const tool = async (name: string, args: object, who: Access) => {
    const reply = await send('tools/call', { name, arguments: args }, who);
    return reply.error ?? { error: reply.result.isError, text: reply.result.content[0].text };
  };
  const names = async (who: Access) => (await send('tools/list', {}, who)).result.tools.map((item: any) => item.name);

  it('introduces itself and ignores notifications', async () => {
    expect((await send('initialize', { protocolVersion: '2025-06-18' }, access(writer))).result).toMatchObject({
      protocolVersion: '2025-06-18',
      serverInfo: { name: 'pressa' },
    });
    expect(await answer({ jsonrpc: '2.0', method: 'notifications/initialized' }, access(writer))).toBeNull();
    expect((await send('nothing', {}, access(writer))).error.code).toBe(-32601);
  });
  it('shows only the tools the role and the key allow', async () => {
    expect(await names(access(admin))).toEqual(expect.arrayContaining(['create_entry', 'trash_entry', 'moderate_comment']));
    expect(await names(access(writer))).toContain('create_entry');
    expect(await names(access(writer))).not.toContain('trash_entry');
    expect(await names(access(writer))).not.toContain('moderate_comment');
    expect(await names(access(admin, false))).not.toContain('create_entry');
    expect((await tool('trash_entry', { type: 'post', id: 1 }, access(writer))).code).toBe(-32602);
  });
  it('checks arguments and creates drafts', async () => {
    expect((await tool('create_entry', { type: 'post' }, access(writer))).error).toBe(true);
    expect((await tool('create_entry', { type: 'post', title: 'A', evil: 1 }, access(writer))).text).toContain('Unknown argument');
    expect((await tool('create_entry', { type: 'page', title: 'A' }, access(writer))).error).toBe(true);
    expect(JSON.parse((await tool('create_entry', { type: 'post', title: 'A' }, access(writer))).text)).toMatchObject({
      status: 'draft',
      title: 'A',
    });
    expect((await tool('update_entry', { type: 'post', id: 1, title: 'Mine now' }, access(writer))).error).toBe(true);
  });
  it('takes tools of plugins and lets them go', async () => {
    registerTool('my-plugin', { name: 'count', title: 'Count', description: 'Counts', run: () => 7 });
    expect((await tool('my_plugin_count', {}, access(writer))).text).toBe('7');
    removeTools('my-plugin');
    expect(await names(access(writer))).not.toContain('my_plugin_count');
  });
});
