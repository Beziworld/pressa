import { execFile, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import ts from 'typescript';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createClient, type Entry } from '../clients/js/index.js';
import { openapi, SHAPES } from '../src/core/api-description.ts';
import { developerBar, grouped } from '../src/core/developer-bar.ts';
import { all } from '../src/core/db.ts';
import { keepDraft, placeOf, windowKey } from '../src/core/editing.ts';
import { eventsAfter, watchEvents } from '../src/core/events.ts';
import { previewAddress, previewPass } from '../src/core/headless.ts';
import { EVENTS } from '../src/core/happenings.ts';
import { applyFilters, addFilter } from '../src/core/hooks.ts';
import { setOption } from '../src/core/options.ts';
import { savePost, trashPost } from '../src/core/posts.ts';
import { newProfile, profiled } from '../src/core/profile.ts';
import { createToken } from '../src/core/tokens.ts';
import { ALL } from '../src/pages/api/v1/[...path].ts';
import { ALL as GRAPHQL } from '../src/pages/api/graphql.ts';
import { written } from '../scripts/reference.ts';
import { account, freshSite } from './setup.ts';

let server: Server;
let address = '';
beforeAll(async () => {
  server = createServer(async (incoming, outgoing) => {
    const url = new URL(incoming.url!, address);
    const gone = new AbortController();
    outgoing.on('close', () => gone.abort());
    const request = new Request(url, {
      method: incoming.method,
      headers: incoming.headers as Record<string, string>,
      signal: gone.signal,
      ...(['GET', 'HEAD'].includes(incoming.method!) ? {} : { body: Readable.toWeb(incoming) as ReadableStream, duplex: 'half' }),
    } as RequestInit);
    const context = {
      url,
      request,
      locals: { address: '127.0.0.1', user: null },
      params: { path: url.pathname.replace(/^\/api\/v1\/?/, '') },
    } as any;
    const response = (await (url.pathname === '/api/graphql' ? GRAPHQL : ALL)(context)) as Response;
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.flushHeaders();
    if (response.body)
      Readable.fromWeb(response.body as any)
        .on('error', () => undefined)
        .pipe(outgoing);
    else outgoing.end();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  address = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(async () => {
  await freshSite();
  watchEvents();
});

/** Compares an answer with its description, so neither of them can change alone. */
function fits(value: any, kind: string, place = kind): void {
  if (kind.endsWith('?')) {
    if (value !== null) fits(value, kind.slice(0, -1), place);
    return;
  }
  if (kind.endsWith('[]')) {
    expect(Array.isArray(value), place).toBe(true);
    value.forEach((item: unknown) => fits(item, kind.slice(0, -2), `${place}[]`));
    return;
  }
  const map = /^map<(.+)>$/.exec(kind)?.[1];
  if (map) {
    Object.values(value).forEach((item) => fits(item, map, `${place}{}`));
    return;
  }
  const shape = SHAPES[kind];
  if (shape) {
    expect(
      Object.keys(value).filter((name) => !shape.properties[name]),
      `${place}: unknown properties`,
    ).toEqual([]);
    for (const [name, property] of Object.entries(shape.properties))
      if (!(property.rare && value[name] === undefined)) {
        expect(value[name], `${place}.${name}`).not.toBeUndefined();
        fits(value[name], property.kind, `${place}.${name}`);
      }
    return;
  }
  if (kind === 'integer') expect(Number.isInteger(value), place).toBe(true);
  else if (kind === 'boolean') expect(typeof value, place).toBe('boolean');
  else if (kind === 'map') expect(typeof value, place).toBe('object');
  else if (kind === 'date') expect(Number.isFinite(Date.parse(value)), place).toBe(true);
  else expect(typeof value, place).toBe('string');
}

it('keeps what is written from the code up to date', () => {
  for (const [file, text] of Object.entries(written()))
    expect(existsSync(file) && readFileSync(file, 'utf8').replace(/\r/g, ''), `${file}: run npm run reference`).toBe(text);
});

it('answers as the description says, through the client for JavaScript', async () => {
  const boss = await account('boss', 'administrator');
  const site = createClient({ url: `${address}/`, key: await createToken(boss, 'test', true, 0) });
  fits(await site.site(), 'Site');
  const made = await site.create('post', { title: 'Pierwszy', content: '<p>Treść.</p>', status: 'publish', fields: { cena: 12 } });
  fits(made, 'Entry');
  expect(made.source).toBe('<p>Treść.</p>');
  fits(await site.list('post', { per_page: 5 }), 'EntryList');
  fits(await site.terms('category'), 'Term[]');
  fits(await site.authors(), 'Author[]');
  fits(await site.folders(), 'Folder[]');
  const file = await site.upload(new Blob([readFileSync('themes/one/screenshot.webp')]), { name: 'zdjęcie.webp', alt: 'Opis' });
  fits(file, 'Media');
  fits(await site.media({ folder: 0 }), 'MediaList');
  const changed = await site.update('post', made.id, { title: 'Drugi', image: file.id, version: made.version });
  expect([changed.title, changed.image?.alt]).toEqual(['Drugi', 'Opis']);
  await expect(site.update('post', made.id, { title: 'Trzeci', version: made.version })).rejects.toMatchObject({
    name: 'PressaError',
    status: 409,
  });
  for (let n = 0; n < 4; n++) await site.create('post', { title: `Wpis ${n}`, status: 'publish' });
  const titles: string[] = [];
  for await (const entry of site.all('post', { per_page: 2, sort: 'title', order: 'asc' })) titles.push(entry.title);
  expect(titles).toEqual(['Drugi', 'Wpis 0', 'Wpis 1', 'Wpis 2', 'Wpis 3']);
  expect(await site.graphql('{ entries(type: "post") { total } }')).toEqual({ entries: { total: 5 } });
  await site.remove('post', made.id);
  expect(await createClient({ url: address }).find('post', made.id)).toBeNull();
  const description = await (await fetch(`${address}/api/v1/openapi.json`)).json();
  expect(description.paths['/content/{type}/{key}'].patch.operationId).toBe('update');
  // Every reference inside of the description leads somewhere.
  for (const [, name] of JSON.stringify(openapi()).matchAll(/#\/components\/schemas\/(\w+)/g))
    expect(description.components.schemas[name], name).toBeTruthy();
});

it('tells programs what has changed, also after a break in the connection', async () => {
  const boss = await account('boss', 'administrator');
  const site = createClient({ url: address });
  const { last } = await site.eventsAfter();
  const heard: string[] = [];
  const stop = site.onEvent(({ name, data }) => heard.push(`${name} ${data.title ?? data.slug ?? ''}`), {
    names: ['content.published', 'content.updated', 'content.removed'],
  });
  await new Promise((resolve) => {
    setTimeout(resolve, 300);
  });
  await savePost({ title: 'Tajny szkic', author_id: boss.id, status: 'draft' }, undefined, boss.id);
  const post = await savePost({ title: 'Nowość', author_id: boss.id, status: 'publish' }, undefined, boss.id);
  await vi.waitFor(() => expect(heard).toEqual(['content.published Nowość']), 8000);
  server.closeAllConnections();
  await savePost({ title: 'Nowość po zmianie' }, post.id, boss.id);
  await trashPost(post.id);
  await vi.waitFor(
    () => expect(heard).toEqual(['content.published Nowość', 'content.updated Nowość po zmianie', 'content.removed nowosc']),
    12_000,
  );
  stop();
  const missed = await site.eventsAfter(last, ['content.removed']);
  fits(missed, 'EventList');
  expect(missed.items.map((item) => item.name)).toEqual(['content.removed']);
  expect(JSON.stringify(await eventsAfter(0))).not.toContain('Tajny');
  expect((await fetch(`${address}/api/v1/events?names=secrets`)).status).toBe(422);
});

it('shows words on a site made with another program while they are being written', async () => {
  const [writer, other] = [await account('ola', 'author'), await account('jan', 'author')];
  const post = await savePost({ title: 'Szkic', content: '<p>Stare.</p>', author_id: writer.id, status: 'draft' }, undefined, writer.id);
  expect(previewAddress(writer, post)).toBeNull();
  await setOption('front_preview', 'https://front.example.com/preview?id={id}&token={token}');
  const token = new URL(previewAddress(writer, post)!).searchParams.get('token')!;
  const site = createClient({ url: address });
  const place = `${placeOf('post', post, 0, 'pl')}/${windowKey()}`;
  const seen: Entry[] = [];
  const stop = site.onPreview(token, (entry) => seen.push(entry));
  await vi.waitFor(() => expect(seen.length).toBe(1), 8000);
  await keepDraft(writer, place, post, post.version, [
    ['title', 'Szkic pisany'],
    ['content', '<p>Nowe <script>x()</script>słowa.</p>'],
  ]);
  await vi.waitFor(() => expect(seen.at(-1)!.title).toBe('Szkic pisany'), 8000);
  stop();
  expect(seen.at(-1)).toMatchObject({ unsaved: true, content: expect.stringContaining('słowa.') });
  expect(seen.at(-1)!.content).not.toContain('script');
  fits(await site.preview(token), 'Entry');
  // The pass opens this entry only, and only as it was given.
  await expect(site.preview(token.replace(`preview.${post.id}.`, `preview.${post.id + 1}.`))).rejects.toMatchObject({ status: 401 });
  await expect(site.preview(previewPass(other, post))).rejects.toMatchObject({ status: 403 });
  await expect(createClient({ url: address, key: token }).create('post', { title: 'x' })).rejects.toMatchObject({ status: 401 });
  // Nobody else hears about unsaved work of another person.
  expect(seen.some((entry) => 'source' in entry)).toBe(false);
});

it('declares every method of the client and none that is missing', async () => {
  const text = readFileSync('clients/js/index.d.ts', 'utf8');
  const source = ts.createSourceFile('index.d.ts', text, ts.ScriptTarget.Latest, true);
  expect((source as any).parseDiagnostics.map((fault: { messageText: unknown }) => fault.messageText)).toEqual([]);
  const client = source.statements.find(
    (item) => ts.isInterfaceDeclaration(item) && item.name.text === 'Client',
  ) as ts.InterfaceDeclaration;
  const declared = [...new Set(client.members.map((member) => (member.name as ts.Identifier).text))].sort();
  expect(declared).toEqual(Object.keys(createClient({ url: 'https://example.com' })).sort());
  const php = [...readFileSync('clients/php/src/Client.php', 'utf8').matchAll(/public function (\w+)\(/g)].map((found) => found[1]);
  // A lasting connection is of no use to a script of PHP, so it only asks for events.
  expect(declared.filter((name) => !php.includes(name))).toEqual(['onEvent', 'onPreview']);
});

it('changes terms, menus, comments, files and subscriptions through the client', async () => {
  const boss = await account('boss', 'administrator');
  const site = createClient({ url: address, key: await createToken(boss, 'test', true, 0) });
  const term = await site.addTerm('category', { name: 'Nowa' });
  fits(term, 'Term');
  expect((await site.changeTerm('category', term.id, { name: 'Zmieniona' })).name).toBe('Zmieniona');
  expect(await site.removeTerm('category', term.id)).toBeUndefined();
  expect((await site.terms('category')).some((item) => item.id === term.id)).toBe(false);

  const menu = await site.addMenu({ name: 'Górne', places: ['primary'], items: [{ kind: 'url', label: 'Start', url: '/' }] });
  fits(menu, 'Menu');
  expect((await site.menus()).map((item) => item.id)).toContain(menu.id);
  const links = await site.navigation('primary');
  fits(links, 'Link[]');
  expect(links.map((link) => link.label)).toEqual(['Start']);
  expect((await site.changeMenu(menu.id, { name: 'Główne' })).name).toBe('Główne');
  expect((await site.menu(menu.id)).name).toBe('Główne');
  await site.removeMenu(menu.id);
  await expect(site.menu(menu.id)).rejects.toMatchObject({ status: 404 });

  const post = await savePost({ title: 'Z uwagami', author_id: boss.id, status: 'publish' }, undefined, boss.id);
  const comment = await site.comment({ entry: post.id, content: 'Pierwszy' });
  fits(comment, 'Comment');
  expect((await site.changeComment(comment.id, { content: 'Poprawiony' })).content).toBe('Poprawiony');
  expect((await site.comments({ entry: post.id })).total).toBe(1);
  await site.removeComment(comment.id);
  expect((await site.comments({ entry: post.id })).total).toBe(0);

  const file = await site.upload(new Blob([readFileSync('themes/one/screenshot.webp')]), { name: 'zdjecie.webp' });
  expect((await site.describeMedia(file.id, { alt: 'Opis' })).alt).toBe('Opis');
  await site.removeMedia(file.id);
  expect((await site.media()).total).toBe(0);

  const hook = await site.subscribe({ url: 'https://example.com/hook', event: 'post.published' });
  fits(hook, 'HookSecret');
  expect((await site.hooks()).map((item) => item.id)).toEqual([hook.id]);
  const about = SHAPES.HookInput!.properties.event!.about;
  expect([...about.matchAll(/`([^`]+)`/g)].map((found) => found[1])).toEqual(Object.keys(EVENTS));
  await site.unsubscribe(hook.id);
  expect(await site.hooks()).toEqual([]);
});

const php = spawnSync('php', ['-m'], { encoding: 'utf8' });
it.skipIf(php.status !== 0 || !/^curl$/m.test(php.stdout))('gives the same through the client for PHP', async () => {
  const boss = await account('boss', 'administrator');
  const key = await createToken(boss, 'test', true, 0);
  const script = path.join(tmpdir(), `pressa-client-${process.pid}.php`);
  writeFileSync(
    script,
    `<?php
spl_autoload_register(fn (string $name) => require ${JSON.stringify(path.resolve('clients/php/src').replaceAll('\\', '/'))} . '/' . substr($name, 7) . '.php');
$site = new Pressa\\Client($argv[1], $argv[2]);
$entry = $site->create('post', ['title' => 'Z PHP', 'content' => '<p>Zażółć</p>', 'status' => 'publish']);
$changed = $site->update('post', $entry->id, ['title' => 'Z PHP 2', 'version' => $entry->version]);
try { $site->update('post', $entry->id, ['title' => 'x', 'version' => $entry->version]); } catch (Pressa\\PressaException $error) { $refused = $error->getCode(); }
$term = $site->addTerm('category', ['name' => 'Z PHP']);
$term = $site->changeTerm('category', $term->id, ['name' => 'Po zmianie']);
$menu = $site->addMenu(['name' => 'Menu', 'places' => ['primary'], 'items' => [['kind' => 'url', 'label' => 'Start', 'url' => '/']]]);
$comment = $site->comment(['entry' => $entry->id, 'content' => 'Uwaga']);
$hook = $site->subscribe('https://example.com/hook', 'post.published');
$extra = [$term->name, $site->navigation('primary')[0]->label, count($site->menus()), $site->comments(['entry' => $entry->id])->total, count($site->hooks())];
$site->removeTerm('category', $term->id);
$site->removeMenu($menu->id);
$site->removeComment($comment->id);
$site->unsubscribe($hook->id);
$file = $site->upload(${JSON.stringify(path.resolve('themes/one/screenshot.webp').replaceAll('\\', '/'))}, ['alt' => 'Opis']);
echo json_encode(['extra' => $extra, 'left' => count($site->hooks()), 'title' => $changed->title, 'content' => $entry->content, 'author' => $entry->author->name, 'date' => $entry->published_at->format('Y') === date('Y'), 'refused' => $refused, 'alt' => $file->alt, 'all' => iterator_count($site->all('post')), 'missing' => $site->find('post', 9999), 'types' => count($site->site()->types) > 0, 'terms' => is_array($site->terms('category')), 'total' => $site->graphql('{ entries(type: "post") { total } }')['entries']['total'], 'last' => $site->eventsAfter()->last]);
`,
  );
  const output = await new Promise<string>((resolve, reject) => {
    execFile('php', [script, address, key], { encoding: 'utf8' }, (error, stdout, stderr) =>
      error ? reject(new Error(stdout + stderr)) : resolve(stdout),
    );
  });
  expect(JSON.parse(output)).toEqual({
    extra: ['Po zmianie', 'Start', 1, 1, 1],
    left: 0,
    title: 'Z PHP 2',
    content: expect.stringContaining('Zażółć'),
    author: boss.name,
    date: true,
    refused: 409,
    alt: 'Opis',
    all: 1,
    missing: null,
    types: true,
    terms: true,
    total: 1,
    last: expect.any(Number),
  });
});

it('measures queries, listeners and parts of a page only for the person who asked', async () => {
  addFilter('excerpt', (value) => value, 10, 'mierzona');
  const profile = newProfile();
  await profiled(profile, async () => {
    await all('SELECT id FROM {posts} WHERE id = ?', 1);
    await all('SELECT id FROM {posts} WHERE id = ?', 2);
    await applyFilters('excerpt', 'x', {} as never);
  });
  await all('SELECT 1 AS other');
  const queries = profile.list.filter((item) => item.kind === 'query');
  expect(queries.map((item) => item.name)).toEqual(['SELECT id FROM {posts} WHERE id = ?', 'SELECT id FROM {posts} WHERE id = ?']);
  expect(grouped(queries)).toMatchObject([{ times: 2, owner: 'core' }]);
  expect(profile.list.find((item) => item.kind === 'hook')).toMatchObject({ name: 'excerpt', owner: 'mierzona' });
  expect(developerBar(profile)).toContain('SELECT id FROM {posts} WHERE id = ?');
});
