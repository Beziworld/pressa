import { createDecipheriv, createECDH, createHmac, createPublicKey, verify } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { adviceFor, faultOf } from '../src/admin/advice.ts';
import { findCommands } from '../src/admin/commands.ts';
import { helpFor } from '../src/admin/help.ts';
import { fullNavigation } from '../src/admin/nav.ts';
import { arranged, saveArrangement } from '../src/core/dashboard.ts';
import { readyPages } from '../src/core/library.ts';
import { addSamples, untouched } from '../src/core/samples.ts';
import { kinds, startSite } from '../src/core/site-start.ts';
import { all, count, run } from '../src/core/db.ts';
import { endPass, guestUser, inviteGuest, isGuestPass, isOpenToGuest, listPasses } from '../src/core/guest.ts';
import { sendMail } from '../src/core/mail.ts';
import { addFilter, removeFilter } from '../src/core/hooks.ts';
import { findMenu, saveMenu } from '../src/core/menus.ts';
import { option, setOption } from '../src/core/options.ts';
import * as outside from '../src/core/outside.ts';
import { deleteTerm, findPost, findTerm, savePost, saveTerm } from '../src/core/posts.ts';
import { addDevice, devicesOf, pushKeys, pushTo, seal } from '../src/core/push.ts';
import { roles } from '../src/core/roles.ts';
import { offerUndo, optionsNow, optionSteps, undo } from '../src/core/undo.ts';
import { can } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

beforeEach(freshSite);
const b64 = (value: string): Buffer => Buffer.from(value, 'base64url');
it('encrypts notifications as the standard shows in its example', () => {
  const sealed = seal(
    Buffer.from('When I grow up, I want to be a watermelon'),
    { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    b64('DGv6ra1nlYgDCS1FRnbzlw'),
    b64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
  );
  expect(sealed.toString('base64url')).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});
/** Opens a message the way a browser does. */
function unseal(sealed: Buffer, own: ReturnType<typeof createECDH>, auth: Buffer): string {
  const [salt, theirs, rest] = [sealed.subarray(0, 16), sealed.subarray(21, 86), sealed.subarray(86)];
  const derive = (key: Uint8Array, by: Uint8Array, info: Uint8Array, length: number): Buffer<ArrayBuffer> =>
    createHmac('sha256', createHmac('sha256', by).update(key).digest())
      .update(info)
      .update(Buffer.from([1]))
      .digest()
      .subarray(0, length) as Buffer<ArrayBuffer>;
  const shared = derive(
    Uint8Array.from(own.computeSecret(theirs)),
    Uint8Array.from(auth),
    Buffer.concat([Buffer.from('WebPush: info\0'), own.getPublicKey(), theirs]),
    32,
  );
  const open = createDecipheriv(
    'aes-128-gcm',
    derive(shared, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
    derive(shared, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );
  open.setAuthTag(rest.subarray(-16));
  const plain = Buffer.concat([open.update(rest.subarray(0, -16)), open.final()]);
  return plain.subarray(0, plain.lastIndexOf(2)).toString();
}
it('turns messages for people of the site into notifications with the subject only', async () => {
  const ola = await account('ola', 'editor');
  const own = createECDH('prime256v1');
  own.generateKeys();
  const auth = Buffer.alloc(16, 7);
  await addDevice(
    ola.id,
    {
      endpoint: 'https://push.example.com/abc',
      keys: { p256dh: own.getPublicKey().toString('base64url'), auth: auth.toString('base64url') },
    },
    'Chrome, Android',
  );
  await expect(addDevice(ola.id, { endpoint: 'http://localhost/x', keys: {} }, 'x')).rejects.toThrow();
  const calls: { url: string; headers: Record<string, string>; body: Buffer }[] = [];
  let status = 201;
  const spy = vi.spyOn(outside, 'requestOutside').mockImplementation(async (url, options) => {
    calls.push({ url, headers: options!.headers!, body: options!.body! });
    return { status, statusText: '', headers: {}, body: Buffer.alloc(0) };
  });
  const transport = () => ({ name: 'test', send: async () => undefined });
  addFilter('mail.transport', transport);
  await sendMail({
    to: ola.email,
    subject: 'Nowy komentarz',
    html: '<p>Tajna treść klienta</p><a href="http://localhost:4321/admin/comments?status=pending&amp;x=1">Zobacz</a>',
  });
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  const message = JSON.parse(unseal(calls[0].body, own, auth));
  expect(message).toMatchObject({ title: 'Nowy komentarz', body: '' });
  expect(message.url).toMatch(/^\/admin/);
  const [, claim, signature, key] = /^vapid t=([\w-]+\.[\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(calls[0].headers.Authorization)!;
  const point = b64(key);
  expect(key).toBe((await pushKeys()).public);
  expect(
    verify(
      'sha256',
      Buffer.from(claim),
      {
        key: createPublicKey({
          format: 'jwk',
          key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') },
        }),
        dsaEncoding: 'ieee-p1363',
      },
      b64(signature),
    ),
  ).toBe(true);
  expect(JSON.parse(b64(claim.split('.')[1]).toString()).aud).toBe('https://push.example.com');
  // A link to a new password never shows up on a locked phone, and strangers have no devices.
  await sendMail({ to: ola.email, subject: 'Nowe hasło', html: '<a href="x">x</a>', private: true });
  await sendMail({ to: 'klient@example.com', subject: 'Zamówienie', html: '<p>x</p>' });
  await new Promise((resolve) => {
    setTimeout(resolve, 60);
  });
  expect(calls).toHaveLength(1);
  status = 410;
  await pushTo((await devicesOf(ola.id))[0], { title: 'x' });
  expect(await devicesOf(ola.id)).toEqual([]);
  expect(await count("SELECT COUNT(*) FROM {options} WHERE name = 'push_keys' AND value LIKE '%BEGIN%'")).toBe(0);
  spy.mockRestore();
  removeFilter('mail.transport', transport);
});
it('lets a guest look and nothing more', async () => {
  const token = await inviteGuest('Klient', 2);
  expect(await isGuestPass(token)).toBe(true);
  expect([
    await isGuestPass(token.replace(/.$/, (last) => (last === 'x' ? 'y' : 'x'))),
    await isGuestPass(''),
    await isGuestPass(undefined),
  ]).toEqual([false, false, false]);
  expect((await all('SELECT ref, data FROM {plugin_records}')).some((row) => JSON.stringify(row).includes(token))).toBe(false);
  for (const path of ['/admin', '/admin/content/post', '/admin/content/post/12', '/admin/media', '/admin/customize', '/admin/seo/overview'])
    expect([path, isOpenToGuest(path, 'GET'), isOpenToGuest(path, 'POST')]).toEqual([path, true, false]);
  for (const path of [
    '/admin/users',
    '/admin/users/1',
    '/admin/settings/general',
    '/admin/content/post/export.csv',
    '/admin/content/post/import',
    '/admin/x/shop/orders',
    '/admin/comments',
    '/admin/plugins',
    '/admin/api/live',
    '/admin/api/editing',
    '/admin/security',
    '/admin/undo',
    '/admin/versions/1',
    '/admin/guest',
    '/admin/mail',
    '/admin/approvals',
  ])
    expect([path, isOpenToGuest(path, 'GET')]).toEqual([path, false]);
  const guest = guestUser();
  for (const right of [
    'manage_users',
    'manage_options',
    'manage_plugins',
    'moderate',
    'view_entries',
    'use_api',
    'view_activity',
    'manage_backups',
    '*',
  ])
    expect([right, can(guest, right)]).toEqual([right, false]);
  // Nobody can be given the role of a guest.
  expect(Object.keys(roles())).not.toContain(guest.role);
  await run("UPDATE {plugin_records} SET data = REPLACE(data, '20', '19') WHERE kind = 'guest'");
  expect(await isGuestPass(token)).toBe(false);
  await endPass((await listPasses())[0].id);
  expect(await listPasses()).toEqual([]);
});
it('understands what somebody wants to do', async () => {
  const boss = await account('boss', 'administrator');
  const ids = (question: string, user = boss) => findCommands(question, user).map((command) => command.id);
  expect(ids('dodaj stronę')[0]).toBe('new-page');
  expect(ids('napisz wpis')[0]).toBe('new-post');
  expect(ids('wyłącz komentarze')[0]).toBe('comments-off');
  expect(ids('kopia zapasowa')).toEqual(['backup']);
  expect(ids('ciemny')[0]).toBe('look');
  expect(ids('jednorożec')).toEqual([]);
  await setOption('comments_enabled', false);
  expect(ids('komentarze')[0]).toBe('comments-on');
  expect(ids('wyłącz komentarze', await account('ola', 'author'))).toEqual([]);
});
it('takes back settings, menus and terms', async () => {
  const boss = await account('boss', 'administrator');
  const before = optionsNow(['site_title', 'tagline']);
  await setOption('site_title', 'Nowa');
  const steps = optionSteps(before);
  expect(steps).toHaveLength(1);
  await undo((await offerUndo(boss.id, 'x', steps))!, boss.id);
  expect(option('site_title')).toBe(before.get('site_title'));
  const item = (url: string) => ({ kind: 'url', ref: null, url, label: url, blank: false, depth: 0 });
  const menu = await saveMenu('Główne', [item('/a')]);
  const old = (await findMenu(menu))!.items;
  await saveMenu('Główne', [item('/b')], menu);
  await undo(
    (await offerUndo(boss.id, 'x', [{ what: 'menu', id: menu, name: 'Główne', items: old, after: (await findMenu(menu))!.items }]))!,
    boss.id,
  );
  expect((await findMenu(menu))!.items[0].url).toBe('/a');
  const term = Number(await saveTerm({ taxonomy: 'category', name: 'Psy' }));
  const post = await savePost({ title: 'A', status: 'publish', terms: { category: [term] } });
  const row = (await all('SELECT * FROM {terms} WHERE id = ?', term))[0];
  await deleteTerm(term);
  await undo((await offerUndo(boss.id, 'x', [{ what: 'term', row, posts: [post.id, 9999] }]))!, boss.id);
  expect((await findTerm(term))?.name).toBe('Psy');
  expect(await count('SELECT COUNT(*) FROM {term_links} WHERE term_id = ?', term)).toBe(1);
});
it('says what to do about an error, without words of the database', () => {
  expect(adviceFor('Nie masz uprawnień do tej operacji.')?.why).toContain('rola');
  expect(faultOf('ENOSPC')).toMatchObject({ text: 'Na serwerze skończyło się miejsce.', to: '/admin/tools' });
  expect([adviceFor('Podaj nazwę.'), faultOf('dziwny')]).toEqual([null, null]);
});
// Drawing the sample pictures takes a while on a small machine.
it('builds a site from a few answers and clears samples nobody has touched', async () => {
  const boss = await account('boss', 'administrator');
  await addSamples(boss.id);
  const samples = await untouched();
  expect(samples.length).toBeGreaterThan(6);
  await savePost({ title: 'Mój wpis' }, samples[0].id, boss.id);
  const { pages } = await startSite(
    {
      kind: 'restaurant',
      title: 'Bistro <b>',
      tagline: 'Kuchnia domowa',
      phone: '600 100 200',
      email: 'bistro@example.com',
      address: 'Długa 5, Kraków',
      color: '#a3341c',
      theme: 'table',
      pages: ['menu', 'contact', 'nieznana'],
      blog: true,
      clear: true,
      closed: true,
    },
    boss.id,
  );
  expect(pages.map((page) => page.title)).toEqual(['Strona główna', 'Menu', 'Kontakt', 'Na wynos', 'Aktualności']);
  expect((await findPost(samples[0].id))!.status).toBe('publish');
  expect(await untouched()).toEqual([]);
  const all_ = pages.map((page) => page.content).join('');
  expect(all_).toContain('Długa 5, Kraków');
  expect(all_).toContain('600 100 200');
  // Nothing is left that a visitor would see as a hole.
  expect(all_).not.toMatch(/<img>|<div class="block-gallery[^"]*"><\/div>|00-000 Miasto/);
  expect([option('front_page'), option('posts_page'), option('theme'), option('maintenance')]).toEqual([
    pages[0].id,
    pages.at(-1)!.id,
    'table',
    true,
  ]);
  expect((await findMenu(option('menu_locations').primary))!.items.map((item) => item.ref)).toEqual(pages.slice(1).map((page) => page.id));
  await expect(startSite({ kind: 'x' } as never, boss.id)).rejects.toThrow('Wybierz');
  for (const kind of kinds())
    for (const page of kind.pages)
      expect(
        readyPages().some((item) => item.id === page),
        `${kind.id}/${page}`,
      ).toBe(true);
}, 60_000);
it('keeps the arrangement of the start screen in good order', async () => {
  expect(arranged(1)).toEqual({ main: ['todo', 'planned', 'recent', 'stats'], side: ['steps', 'draft', 'health', 'speed'], hidden: [] });
  await saveArrangement(1, { main: ['draft', 'todo', 'todo', '<x>'], side: ['draft', 'recent'], hidden: ['speed', 'nieznany'] });
  expect(arranged(1, [{ key: 'shop:today', column: 'side' }])).toEqual({
    main: ['draft', 'todo', 'planned', 'stats'],
    side: ['recent', 'steps', 'health', 'shop:today'],
    hidden: ['speed'],
  });
  await saveArrangement(1, null);
  expect(arranged(1).hidden).toEqual([]);
});
it('has help for every screen of the menu', async () => {
  const boss = await account('boss', 'administrator');
  const other = helpFor('/admin/nieznany').about;
  const urls = (await fullNavigation(boss))
    .flatMap((group) => group.items)
    .map((item) => item.url)
    .filter((url) => !url.startsWith('/admin/x/'));
  expect(urls.filter((url) => helpFor(url).about === other)).toEqual([]);
});
