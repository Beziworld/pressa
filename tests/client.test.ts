import { afterEach, beforeEach, expect, it } from 'vitest';
import { approvalOf, approvalsFor, approve, giveBack, mayApprove, stepsFor, WAITING, watchApprovals } from '../src/core/approvals.ts';
import { clientReport, periodOf, sendClientReport } from '../src/core/client-report.ts';
import { all, count, insert } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { layoutOf, LOCK, sameLayout } from '../src/core/layout-lock.ts';
import type { Message } from '../src/core/mail.ts';
import { setOption } from '../src/core/options.ts';
import { applyPlans, findPlan, movePlan, planChanges } from '../src/core/planned.ts';
import { findPost, meta, savePost, type Post } from '../src/core/posts.ts';
import { roles, saveRole } from '../src/core/roles.ts';
import { allowScript, mayPrint, noteBlocked, scriptPolicy, wantedScripts, withdrawScript } from '../src/core/scripts.ts';
import { findUser, saveUser, type User } from '../src/core/users.ts';
import { library } from '../src/core/library.ts';
import { cleanHtml } from '../src/core/util.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
const person = async (login: string, role: string): Promise<User> =>
  (await findUser(await saveUser({ login, email: `${login}@example.com`, name: login, role, password: 'something-long-55' })))!;
beforeEach(async () => {
  await freshSite();
  watchApprovals();
  sent.length = 0;
  for (const name of ['approvals', 'layout_lock', 'scripts_allowed', 'scripts_wanted']) await setOption(name, []);
  await setOption('scripts_guard', false);
  await setOption('roles', {});
  await setOption('report_to', '');
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async (message) => {
        sent.push(message);
      },
    }),
    10,
    'test',
  );
});
afterEach(() => removeOwner('test'));
const PAGE =
  '<h2>Oferta</h2><p>Tekst</p><div class="block-columns is-wide"><div class="block-column"><h3>A</h3><p class="ink-muted">a</p></div><div class="block-column"><h3>B</h3><p class="ink-muted">b</p></div></div><ul><li><p>raz</p></li></ul>';

it('tells a change of words from a change of the build', () => {
  const same = PAGE.replace('Oferta', 'Nasza <strong>oferta</strong>')
    .replace('<p>Tekst</p>', '<p>Jeden</p><p>Dwa <a href="/x/">trzy</a></p>')
    .replace('<li><p>raz</p></li>', '<li><p>raz</p></li><li><p>dwa</p></li>')
    .replace('<h3>A</h3>', '<h3>A<br>b</h3>');
  expect(sameLayout(PAGE, same)).toBe(true);
  for (const broken of [
    PAGE.replace('<h2>Oferta</h2>', ''),
    PAGE.replace('is-wide', 'is-full'),
    PAGE.replace('<h3>B</h3>', '<h4>B</h4>'),
    `${PAGE}<hr>`,
    PAGE.replace('<p>Tekst</p>', '<p class="align-center">Tekst</p>'),
    PAGE.replace('<h2>Oferta</h2><p>Tekst</p>', '<p>Tekst</p><h2>Oferta</h2>'),
    `${PAGE}<div class="block-dynamic" data-block="posts" data-attrs="{}"></div>`,
  ])
    expect(sameLayout(PAGE, broken)).toBe(false);
  expect(
    sameLayout(
      '<figure class="block-image"><img src="/a.jpg" alt="a"><figcaption>x</figcaption></figure>',
      '<figure class="block-image"><img src="/b.jpg" alt=""><figcaption></figcaption></figure>',
    ),
  ).toBe(true);
  for (const { id, html } of library()) expect([id, layoutOf(cleanHtml(html)) === layoutOf(html)]).toEqual([id, true]);
});
it('lets a client change words of a locked page and nothing else, whichever way the save comes', async () => {
  const [boss, client] = [await person('boss', 'administrator'), await person('client', 'editor')];
  const post = await savePost({ type: 'page', status: 'publish', title: 'P', content: PAGE, meta: { [LOCK]: true } }, undefined, boss.id);
  await savePost({ content: PAGE.replace('Tekst', 'Nowy') }, post.id, client.id);
  await expect(savePost({ content: `${PAGE}<hr>` }, post.id, client.id)).rejects.toThrow('zablokowany');
  await savePost({ meta: { [LOCK]: false } }, post.id, client.id);
  expect((await meta(post.id))[LOCK]).toBe(true);
  await savePost({ content: `${PAGE}<hr>` }, post.id, boss.id);
  await setOption('layout_lock', ['post']);
  const other = await savePost({ type: 'post', title: 'W', content: PAGE }, undefined, client.id);
  await expect(savePost({ content: '<p>x</p>' }, other.id, client.id)).rejects.toThrow('zablokowany');
  await saveRole('administrator', 'Redaktor', [...roles().editor.caps, 'edit_layout'], 'editor');
  await savePost({ content: '<p>x</p>' }, other.id, client.id);
});
it('keeps a field for chosen roles', async () => {
  const [boss, client] = [await person('boss', 'administrator'), await person('client', 'editor')];
  await insert('field_groups', {
    name: 'g',
    title: 'G',
    active: 1,
    position: 0,
    location: JSON.stringify([[{ param: 'type', operator: '==', value: 'page' }]]),
    fields: JSON.stringify([
      { name: 'cena', label: 'Cena', type: 'text', roles: ['author'] },
      { name: 'opis', label: 'Opis', type: 'text' },
    ]),
  });
  const post = await savePost({ type: 'page', title: 'P', meta: { cena: '10', opis: 'a' } }, undefined, boss.id);
  await savePost({ meta: { cena: '1', opis: 'b' } }, post.id, client.id);
  expect(await meta(post.id)).toMatchObject({ cena: '10', opis: 'b' });
});
it('takes a new entry through every step and puts it on the site after the last one', async () => {
  const [writer, editor, chief] = [
    await person('writer', 'author'),
    await person('editor', 'editor'),
    await person('chief', 'administrator'),
  ];
  await setOption('approvals', [{ type: 'post', steps: [{ role: 'editor' }, { role: 'administrator' }] }]);
  expect(stepsFor('post')).toEqual(['editor', 'administrator']);
  let post = await savePost({ type: 'post', status: 'publish', title: 'Nowy', content: '<p>a</p>' }, undefined, writer.id);
  expect(post.status).toBe('pending');
  await expect.poll(() => sent.map((message) => message.to)).toEqual(['editor@example.com']);
  const first = (await approvalOf(post))!;
  expect([mayApprove(writer, first), mayApprove(editor, first), (await approvalsFor(editor)).length]).toEqual([false, true, 1]);
  await expect(approve(writer, post, first.mark)).rejects.toThrow('kolej');
  expect(await approve(editor, post, first.mark)).toBe(false);
  // A change after a consent starts the way anew.
  post = await savePost({ content: '<p>b</p>' }, post.id, writer.id);
  await expect(approve(chief, post, first.mark)).rejects.toThrow('międzyczasie');
  const next = (await approvalOf(post))!;
  expect(next.done).toEqual([]);
  await approve(editor, post, next.mark);
  expect(await approve(chief, post, next.mark)).toBe(true);
  expect([(await findPost(post.id))!.status, await count('SELECT COUNT(*) FROM {approvals}')]).toEqual(['publish', 0]);
  expect(sent.at(-1)!.to).toBe('writer@example.com');
});
it('keeps the public version until changes are agreed to', async () => {
  const [writer, editor] = [await person('writer', 'author'), await person('editor', 'editor')];
  const post = await savePost({ type: 'post', status: 'publish', title: 'Stary', content: '<p>stary</p>' }, undefined, writer.id);
  await setOption('approvals', [{ type: 'post', steps: [{ role: 'editor' }] }]);
  await expect(savePost({ content: '<p>nowy</p>' }, post.id, writer.id)).rejects.toThrow('zatwierdzenia');
  await planChanges(writer, post, { input: { content: '<p>nowy</p>' }, tags: {} }, WAITING);
  await applyPlans();
  expect((await findPost(post.id))!.content).toBe('<p>stary</p>');
  const plan = (await findPlan(post.id))!;
  await expect(movePlan(post.id, plan.revision, new Date(Date.now() + 1e6).toISOString())).rejects.toThrow('zatwierdzenie');
  const approval = (await approvalOf(post))!;
  await expect(giveBack(editor, post, approval.mark, ' ')).rejects.toThrow('Napisz');
  await giveBack(editor, post, approval.mark, 'Popraw datę');
  expect((await all<{ content: string }>('SELECT content FROM {editorial_notes}'))[0].content).toContain('Popraw datę');
  const results = await Promise.allSettled([approve(editor, post, approval.mark), approve(editor, post, approval.mark)]);
  expect(results.filter((one) => one.status === 'fulfilled' && one.value === true).length).toBe(1);
  expect([(await findPost(post.id))!.content, await findPlan(post.id)]).toEqual(['<p>nowy</p>', null]);
});
it('stops scripts nobody has agreed to and remembers what was stopped', async () => {
  const report = (address: string, directive = 'script-src-elem'): object => ({
    'csp-report': { 'blocked-uri': address, 'effective-directive': directive, 'document-uri': 'https://x.pl/a/?b=1' },
  });
  await noteBlocked(report('https://cdn.example.com/a.js'));
  expect([scriptPolicy(), wantedScripts(), await mayPrint('<script>x</script>', 'A')]).toEqual(['', [], true]);
  await setOption('scripts_guard', true);
  for (const item of [
    report('https://cdn.example.com/a.js'),
    report('https://cdn.example.com/b.js'),
    report('inline'),
    report('javascript:x'),
    report('https://img.example.com/a.png', 'img-src'),
    'x',
    null,
  ])
    await noteBlocked(item);
  expect(wantedScripts()).toMatchObject([{ key: 'https://cdn.example.com', page: '/a/' }]);
  await allowScript('https://cdn.example.com', 'boss');
  expect(scriptPolicy()).toContain("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://cdn.example.com;");
  await withdrawScript('https://cdn.example.com');
  expect(scriptPolicy()).not.toContain('cdn.example.com');
  expect([await mayPrint('<meta name="a">', 'K'), await mayPrint('<script>x</script>', 'K')]).toEqual([true, false]);
  await allowScript(wantedScripts()[0].key, 'boss');
  expect([await mayPrint('<script>x</script>', 'K'), await mayPrint('<script>y</script>', 'K')]).toEqual([true, false]);
});
it('writes to the owner of the site once a month and lets a role have a simpler menu', async () => {
  expect([periodOf('2028-02'), periodOf('x').from.length]).toEqual([{ from: '2028-02-01', to: '2028-02-29' }, 10]);
  addFilter('report.rows', (rows) => [...rows, { group: 'Ruch', label: 'Osoby', value: '<5>' }], 10, 'test');
  expect((await clientReport(periodOf())).at(-1)!.value).toBe('<5>');
  expect(await sendClientReport()).toBe(0);
  await setOption('report_to', 'a@example.com; zly, b@example.com');
  expect([await sendClientReport(), sent.map((message) => message.to), sent[0].html.includes('&lt;5&gt;')]).toEqual([
    2,
    ['a@example.com', 'b@example.com'],
    true,
  ]);
  await saveRole('administrator', 'Redaktor', roles().editor.caps, 'editor', ['/admin/media', 'https://evil.example', '/admin/menus']);
  await saveRole('administrator', 'Redaktor', roles().editor.caps, 'editor');
  expect(roles().editor.hidden).toEqual(['/admin/media', '/admin/menus']);
});
it('takes every new setting to another site and back', async () => {
  const { exportConfig, importConfig, compareConfig } = await import('../src/core/config.ts');
  const { saveLook, lookVersions } = await import('../src/core/themes.ts');
  const { saveMenu, menus } = await import('../src/core/menus.ts');
  await setOption('approvals', [{ type: 'post', steps: [{ role: 'editor' }] }]);
  await setOption('guides', [{ screen: '/admin/media', title: 'A', text: '', video: '' }]);
  await setOption('layout_lock', ['page']);
  await setOption('panel_name', 'Studio');
  await setOption('panel_color', '#0a6b4d');
  await saveRole('administrator', 'Redaktor', roles().editor.caps, 'editor', ['/admin/media']);
  await saveLook('one', { accent: '#111111' }, 'a');
  await saveLook('one', { accent: '#222222' }, 'a');
  await saveMenu('M', [{ kind: 'url', label: 'A', url: '/', depth: 0, wide: true, text: 'opis' }]);
  const files = JSON.parse(JSON.stringify(await exportConfig()));
  expect([Object.keys(files.theme.options), files.settings.report_to, lookVersions('one').length]).toEqual([['one'], undefined, 2]);
  await setOption('approvals', []);
  await setOption('guides', []);
  await setOption('panel_name', '');
  await setOption('roles', {});
  await importConfig(files);
  expect(await compareConfig(files)).toEqual([]);
  expect([stepsFor('post'), roles().editor.hidden, (await menus())[0].items[0]]).toMatchObject([
    ['editor'],
    ['/admin/media'],
    { wide: true, text: 'opis' },
  ]);
});
