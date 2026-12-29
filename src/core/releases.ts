import { allows, canEdit } from './access.ts';
import { duringApproval, needsApproval } from './approvals.ts';
import { demandChecklist } from './checklist.ts';
import { all, asIf, get, insert, isCrossed, json, now, run, transaction, type Param, type Row, type Shades } from './db.ts';
import { holdActions } from './hooks.ts';
import { mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { findMenu, saveMenu, withPlaces, type MenuItem } from './menus.ts';
import { loadOptions, option, setOption } from './options.ts';
import { HELD, planJoined, plansHeld } from './planned.ts';
import { findPost, meta, savePost, SETTINGS, StaleVersion, workingText, type Post, type PostInput } from './posts.ts';
import { siteUrl } from './render.ts';
import { allTypes } from './types.ts';
import { goBack, optionsNow, optionSteps, type Step } from './undo.ts';
import { can, findUser, type User } from './users.ts';
import { cleanHtml, escapeHtml, forVisitors } from './util.ts';

/** A menu as it will be after the release. `from` are its items at the time of the change. */
export interface ReleaseMenu {
  id: number;
  name: string;
  items: MenuItem[];
  from: MenuItem[];
  /** Places of the theme it takes and those it leaves. */ take: string[];
  leave: string[];
}
export type ReleaseState = 'open' | 'planned' | 'done';
interface ReleaseData {
  name: string;
  /** Drafts that appear on the site. */ publish: number[];
  /** Entries that go off the site. */ withdraw: number[];
  menus: ReleaseMenu[];
  due_at: string | null;
  /** The person whose rights the release uses. */ by: number;
  error: string;
  done_at: string;
  steps: Step[];
  /** Changes that have gone live, to wait again when the release is taken back. */
  used: { post_id: number; user_id: number; data: string }[];
}
export interface Release extends ReleaseData {
  id: number;
  state: ReleaseState;
  created_at: string;
}
const EMPTY: ReleaseData = {
  name: '',
  publish: [],
  withdraw: [],
  menus: [],
  due_at: null,
  by: 0,
  error: '',
  done_at: '',
  steps: [],
  used: [],
};
const KEPT_DAYS = 90;
const MINE = "plugin = 'core' AND kind = 'release'";
const read = (row: Row): Release => ({
  ...EMPTY,
  ...json<Partial<ReleaseData>>(row.data, {}),
  id: Number(row.id),
  state: row.ref as ReleaseState,
  created_at: row.created_at,
});

/** Releases are for people who look after content of others too, because one brings work of many. */
export const mayRelease = (user: User | null): boolean =>
  !!user && allTypes().some(({ name }) => can(user, `publish.${name}`) && can(user, `others.${name}`));
export const releases = async (): Promise<Release[]> =>
  (await all(`SELECT * FROM {plugin_records} WHERE ${MINE} ORDER BY id DESC`)).map(read);
export const openReleases = async (): Promise<Release[]> => (await releases()).filter((item) => item.state !== 'done');
export const findRelease = async (id: number): Promise<Release | undefined> => {
  const row = id > 0 ? await get(`SELECT * FROM {plugin_records} WHERE ${MINE} AND id = ?`, id) : undefined;
  return row && read(row);
};
const nameOf = (name: string): string => {
  const clean = name.trim().slice(0, 120);
  if (!clean) throw new Error('Podaj nazwę wydania.');
  return clean;
};
export const addRelease = async (user: User, name: string): Promise<number> =>
  insert('plugin_records', {
    plugin: 'core',
    kind: 'release',
    ref: 'open',
    data: JSON.stringify({ ...EMPTY, name: nameOf(name), by: user.id }),
    created_at: now(),
  });
/** Changes a release while nobody else does; one that is out already does not change any more. */
async function change(id: number, work: (release: Release) => ReleaseState | void): Promise<void> {
  for (let turn = 0; turn < 8; turn++) {
    const row = await get(`SELECT * FROM {plugin_records} WHERE ${MINE} AND id = ?`, id);
    if (!row) throw new Error('Nie ma takiego wydania.');
    const release = read(row);
    if (release.state === 'done') throw new Error('To wydanie jest już na stronie.');
    const state = work(release) ?? release.state;
    const { id: _, state: __, created_at: ___, ...data } = release;
    const { changes } = await run(
      'UPDATE {plugin_records} SET data = ?, ref = ? WHERE id = ? AND data = ? AND ref = ?',
      JSON.stringify(data),
      state,
      id,
      row.data,
      row.ref,
    );
    if (changes || JSON.stringify(data) === row.data) return;
  }
  throw new Error('Ktoś zmienia to wydanie w tej samej chwili. Spróbuj ponownie.');
}
export const renameRelease = (id: number, name: string): Promise<void> =>
  change(id, (release) => {
    release.name = nameOf(name);
  });

/** Puts entries in a release: drafts to appear, or published ones to go off the site. */
export async function putEntries(user: User, id: number, ids: number[], what: 'publish' | 'withdraw'): Promise<number> {
  const taken = new Map(
    (await openReleases()).flatMap((item) => [...item.publish, ...item.withdraw].map((post) => [post, item.id] as const)),
  );
  const good: number[] = [];
  for (const postId of new Set(ids)) {
    const post = await findPost(postId);
    if (!post) continue;
    const title = post.title || t('(bez tytułu)');
    if (!canEdit(user, post) || !allows(user, 'publish', post.type))
      throw new Error(t('{title}: nie masz prawa publikować tej treści.', { title }));
    if (post.status === 'trash') throw new Error(t('{title}: ta treść jest w koszu.', { title }));
    if (what === 'publish' && post.status === 'publish')
      throw new Error(t('{title}: ta treść jest już na stronie. Jej zmiany dodasz do wydania w edytorze.', { title }));
    if (what === 'withdraw' && post.status !== 'publish') throw new Error(t('{title}: tej treści nie ma na stronie.', { title }));
    if (taken.has(postId) && taken.get(postId) !== id) throw new Error(t('{title}: ta treść jest już w innym wydaniu.', { title }));
    good.push(postId);
  }
  if (good.length)
    await change(id, (release) => {
      for (const list of ['publish', 'withdraw'] as const) release[list] = release[list].filter((one) => !good.includes(one));
      release[what].push(...good);
      release.error = '';
    });
  return good.length;
}
export const takeEntry = (id: number, postId: number): Promise<void> =>
  change(id, (release) => {
    for (const list of ['publish', 'withdraw'] as const) release[list] = release[list].filter((one) => one !== postId);
    release.error = '';
  });
/** Keeps a menu for a release instead of showing it at once. */
export async function putMenu(id: number, menuId: number, wanted: { name: string; items: MenuItem[]; places: string[] }): Promise<void> {
  const live = await findMenu(menuId);
  if (!live) throw new Error('Nie ma takiego menu.');
  const held = Object.entries(option('menu_locations'))
    .filter(([, menu]) => menu === menuId)
    .map(([place]) => place);
  await change(id, (release) => {
    release.menus = [
      ...release.menus.filter((item) => item.id !== menuId),
      {
        id: menuId,
        name: wanted.name,
        items: wanted.items,
        from: live.items,
        take: wanted.places.filter((place) => !held.includes(place)),
        leave: held.filter((place) => !wanted.places.includes(place)),
      },
    ];
    release.error = '';
  });
}
export const takeMenu = (id: number, menuId: number): Promise<void> =>
  change(id, (release) => {
    release.menus = release.menus.filter((item) => item.id !== menuId);
    release.error = '';
  });
/** Sets the moment of a release, or takes it away. */
export async function planRelease(user: User, id: number, due: string | null): Promise<void> {
  if (due) {
    if (due <= now()) throw new Error('Podaj datę w przyszłości.');
    await demandReady(user, (await findRelease(id))!);
  }
  await change(id, (release) => {
    Object.assign(release, { due_at: due, error: '', by: user.id });
    return due ? 'planned' : 'open';
  });
}
/** Removes a release. Entries stay as they are, and changes that waited for it wait on without a day. */
export const dropRelease = async (id: number): Promise<void> => {
  await run(`DELETE FROM {plugin_records} WHERE ${MINE} AND id = ?`, id);
};

export interface ReleaseItem {
  what: 'publish' | 'change' | 'withdraw' | 'menu';
  id: number;
  title: string;
  post?: Post;
  /** Why the release cannot go out with it; empty when it can. */ trouble: string;
}
const same = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other);
/** Everything a release brings, with what stands in its way for this person. */
export async function itemsOf(user: User, release: Release): Promise<ReleaseItem[]> {
  const list: ReleaseItem[] = [];
  const wrong = async (post: Post | undefined, what: ReleaseItem['what']): Promise<string> => {
    if (!post) return t('tej treści już nie ma');
    if (post.status === 'trash') return t('treść jest w koszu');
    if (!canEdit(user, post) || !allows(user, 'publish', post.type)) return t('nie masz prawa jej publikować');
    if (needsApproval(user, post.type)) return t('takie treści wymagają zatwierdzenia przez inną osobę');
    if (what === 'publish') {
      if (post.status === 'publish') return t('treść jest już na stronie');
      if (!post.title.trim()) return t('brakuje tytułu');
      return demandChecklist(post.type, post, 'publish').then(
        () => '',
        (error: Error) => t(error.message),
      );
    }
    return post.status === 'publish' ? '' : t('treści nie ma na stronie');
  };
  const add = async (what: ReleaseItem['what'], id: number): Promise<void> => {
    const post = await findPost(id);
    list.push({
      what,
      id,
      title: post && !canEdit(user, post) ? t('Treść innej osoby') : post?.title || t('(bez tytułu)'),
      post,
      trouble: await wrong(post, what),
    });
  };
  for (const id of release.publish) await add('publish', id);
  for (const plan of await plansHeld(release.id)) await add('change', plan.post_id);
  for (const id of release.withdraw) await add('withdraw', id);
  for (const menu of release.menus) {
    const live = await findMenu(menu.id);
    list.push({
      what: 'menu',
      id: menu.id,
      title: menu.name,
      trouble: !live
        ? t('tego menu już nie ma')
        : !can(user, 'edit_menus')
          ? t('nie masz prawa zmieniać menu')
          : same(live.items, menu.from)
            ? ''
            : t('ktoś zmienił to menu na stronie; otwórz je z wydania i zapisz ponownie'),
    });
  }
  return list;
}
async function demandReady(user: User, release: Release): Promise<ReleaseItem[]> {
  const items = await itemsOf(user, release);
  if (!items.length) throw new Error('To wydanie jest puste. Dodaj do niego treści albo menu.');
  const wrong = items.filter((item) => item.trouble);
  if (wrong.length)
    throw new Error(
      t('Wydanie nie wyszło. Najpierw popraw: {list}.', {
        list: wrong
          .map((item) => `${item.title} (${item.trouble})`)
          .join('; ')
          .slice(0, 900),
      }),
    );
  return items;
}
const placesAfter = (menus: ReleaseMenu[]): Record<string, number> => {
  const places: Record<string, number> = { ...option('menu_locations') };
  for (const { id, take, leave } of menus) {
    for (const place of leave) if (places[place] === id) delete places[place];
    for (const place of take) places[place] = id;
  }
  return places;
};
/** What a save is about to replace, in the shape that brings it back. */
async function beforeOf(post: Post, input: PostInput): Promise<PostInput> {
  const before: Record<string, unknown> = {};
  for (const name of ['title', 'excerpt', ...SETTINGS] as const) if (input[name] !== undefined) before[name] = post[name];
  if (input.content !== undefined) before.content = workingText(post);
  if (input.meta) {
    const values = await meta(post.id);
    before.meta = Object.fromEntries(Object.keys(input.meta).map((name) => [name, values[name] ?? null]));
  }
  if (input.terms) {
    const linked = await all(
      'SELECT l.term_id, t.taxonomy FROM {term_links} l JOIN {terms} t ON t.id = l.term_id WHERE l.post_id = ?',
      post.id,
    );
    before.terms = Object.fromEntries(
      Object.keys(input.terms).map((name) => [name, linked.filter((row) => row.taxonomy === name).map((row) => Number(row.term_id))]),
    );
  }
  return before as PostInput;
}
/** The day an entry gets when it appears: its own, unless that is still ahead. */
const dayOf = (post: Post): string => (post.published_at && post.published_at <= now() ? post.published_at : now());

async function goOut(user: User, id: number, planned: boolean): Promise<boolean> {
  const release = await findRelease(id);
  if (!release) throw new Error('Nie ma takiego wydania.');
  if (release.state === 'done') {
    if (planned) return false;
    throw new Error('To wydanie jest już na stronie.');
  }
  // Taken first, so of two processes that begin at once only one goes on.
  if (!(await run(`UPDATE {plugin_records} SET ref = 'done' WHERE ${MINE} AND id = ? AND ref = ?`, id, release.state)).changes)
    return false;
  await demandReady(user, release);
  const steps: Step[] = [];
  const save = async (post: Post, input: PostInput): Promise<void> => {
    const before = await beforeOf(post, input);
    const saved = await savePost(input, post.id, user.id, post.version);
    steps.push({ what: 'post', id: post.id, version: saved.version, before });
  };
  const used: ReleaseData['used'] = [];
  for (const plan of await plansHeld(id)) {
    const post = (await findPost(plan.post_id))!;
    const joined = await planJoined(post, plan, plan.version).catch((error: Error) => {
      throw 'code' in error ? error : new Error(`${post.title}: ${t(error.message)}`);
    });
    await save(post, joined);
    await run('DELETE FROM {planned_changes} WHERE post_id = ? AND revision = ?', plan.post_id, plan.revision);
    used.push({ post_id: post.id, user_id: plan.user_id, data: JSON.stringify({ input: plan.input, tags: plan.tags, release: id }) });
  }
  for (const postId of release.publish) {
    const post = (await findPost(postId))!;
    await save(post, { status: 'publish', published_at: dayOf(post) });
  }
  for (const postId of release.withdraw) await save((await findPost(postId))!, { status: 'draft' });
  for (const menu of release.menus) {
    const live = (await findMenu(menu.id))!;
    await saveMenu(menu.name, menu.items, menu.id);
    steps.push({ what: 'menu', id: menu.id, name: live.name, items: live.items, after: (await findMenu(menu.id))!.items });
  }
  if (release.menus.some((menu) => menu.take.length || menu.leave.length)) {
    const before = optionsNow(['menu_locations']);
    await setOption('menu_locations', placesAfter(release.menus));
    steps.push(...optionSteps(before));
  }
  // Entries of one release may be saved once more because of links between them.
  for (const step of steps) if (step.what === 'post') step.version = (await findPost(step.id))!.version;
  const { id: _, state: __, created_at: ___, ...data } = release;
  await run(
    'UPDATE {plugin_records} SET data = ? WHERE id = ?',
    JSON.stringify({ ...data, due_at: null, error: '', by: user.id, done_at: now(), steps, used }),
    id,
  );
  return true;
}
/** Everything in one piece: when one part fails, the site stays as it was. */
async function together<T>(work: () => Promise<T>, tries: number): Promise<T> {
  for (let turn = 1; ; turn++)
    try {
      return await duringApproval(() => holdActions(() => transaction(work)));
    } catch (error) {
      // The memory may hold values that the database has taken back.
      await loadOptions();
      if (turn >= tries || !(isCrossed(error) || error instanceof StaleVersion)) throw error;
      await new Promise((resolve) => {
        setTimeout(resolve, 60 * turn);
      });
    }
}
export const publishRelease = (user: User, id: number): Promise<boolean> => together(() => goOut(user, id, false), 5);

/**
 * Brings back what was on the site before a release. What somebody has changed since then stays.
 * The release waits again with all its parts, ready for corrections.
 */
export async function undoRelease(user: User, id: number): Promise<{ done: number; all: number }> {
  return together(async () => {
    const release = await findRelease(id);
    if (release?.state !== 'done') throw new Error('Tego wydania nie da się cofnąć.');
    if (!(await run(`UPDATE {plugin_records} SET ref = 'open' WHERE ${MINE} AND id = ? AND ref = 'done'`, id)).changes)
      throw new Error('Tego wydania nie da się cofnąć.');
    for (const step of release.steps) {
      const post = step.what === 'post' ? await findPost(step.id) : undefined;
      if (post && (!canEdit(user, post) || !allows(user, 'publish', post.type)))
        throw new Error(t('{title}: nie masz prawa publikować tej treści.', { title: post.title }));
    }
    if (release.menus.length && !can(user, 'edit_menus')) throw new Error('Nie masz prawa zmieniać menu.');
    let done = 0;
    for (const step of release.steps.toReversed()) {
      if (!(await goBack(step, user.id))) continue;
      done++;
      const plan = step.what === 'post' ? release.used.find((item) => item.post_id === step.id) : undefined;
      const post = plan && (await findPost(plan.post_id));
      if (plan && post && !(await get('SELECT post_id FROM {planned_changes} WHERE post_id = ?', post.id)))
        await insert('planned_changes', {
          post_id: post.id,
          user_id: (await findUser(plan.user_id)) ? plan.user_id : user.id,
          version: post.version,
          revision: crypto.randomUUID(),
          data: plan.data,
          due_at: HELD,
          error: '',
          created_at: now(),
        });
    }
    if (!done) throw new Error('Nic nie cofnęliśmy, bo ktoś zmienił to później.');
    const { id: _, state: __, created_at: ___, ...data } = release;
    await run('UPDATE {plugin_records} SET data = ? WHERE id = ?', JSON.stringify({ ...data, steps: [], used: [], done_at: '' }), id);
    return { done, all: release.steps.length };
  }, 5);
}

/** Lets out every release whose time has come. One that cannot go out waits, and the person who planned it learns why. */
export async function applyReleases(): Promise<number> {
  let done = 0;
  for (const release of await releases()) {
    if (release.state === 'done') {
      if (release.done_at && Date.parse(release.done_at) < Date.now() - KEPT_DAYS * 864e5) await dropRelease(release.id);
      continue;
    }
    if (release.state !== 'planned' || release.error || !release.due_at || release.due_at > now()) continue;
    const user = await findUser(release.by);
    try {
      if (!user || user.disabled) throw new Error('Osoba, która zaplanowała zmiany, nie ma już do nich prawa.');
      if (await together(() => goOut(user, release.id, true), 2)) done++;
    } catch (error) {
      if (isCrossed(error) || error instanceof StaleVersion) continue;
      const known = error instanceof Error && !!error.message && !('code' in error);
      if (!known) console.error('[release]', error);
      const reason = known ? error.message : 'Coś poszło nie tak.';
      await change(release.id, (item) => {
        item.error = reason;
      }).catch((problem) => console.error('[release]', problem));
      if (!user) continue;
      const say = (text: string, values?: Record<string, string>): string => t(text, values, user.language || mainLanguage());
      const url = siteUrl(`/admin/releases?id=${release.id}`);
      await sendMail({
        topic: 'content',
        to: user.email,
        subject: say('Wydanie nie wyszło: {name}', { name: release.name }),
        html: `<p>${escapeHtml(say(reason))}</p><p>${escapeHtml(say('Na stronie nic się nie zmieniło. Popraw wydanie i zaplanuj je ponownie:'))} <a href="${url}">${url}</a></p>`,
      }).catch((problem) => console.error('[release]', problem));
    }
  }
  return done;
}

/** Tables as they will be after a release, for a look at the whole site before it goes out. */
async function shadesOf(release: Release): Promise<Shades> {
  const rows = new Map<number, Row>();
  const fields = new Map<number, Record<string, unknown>>();
  const links = new Map<number, Record<string, number[]>>();
  let columns: string[] = [];
  const known = async (id: number): Promise<Post | undefined> => {
    const post = await findPost(id);
    if (post) columns = Object.keys(post);
    return post;
  };
  for (const plan of await plansHeld(release.id)) {
    const post = await known(plan.post_id);
    if (!post) continue;
    // Looking must not make new tags, so only those that exist already are shown.
    const tags: Record<string, string> = {};
    for (const [name, names] of Object.entries(plan.tags)) {
      const list: string[] = [];
      for (const one of names
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean))
        if (await get('SELECT id FROM {terms} WHERE taxonomy = ? AND name = ?', name, one)) list.push(one);
      tags[name] = list.join(',');
    }
    const input = await planJoined(post, { input: plan.input, tags }, plan.version).catch(() => plan.input);
    const row: Row = {};
    for (const name of ['title', 'excerpt', ...SETTINGS] as const)
      if (input[name] !== undefined && !['status', 'published_at'].includes(name)) row[name] = input[name];
    if (row.slug === '') delete row.slug;
    if (input.content !== undefined) Object.assign(row, { content: forVisitors(cleanHtml(input.content)), working: null });
    rows.set(post.id, row);
    if (input.meta) fields.set(post.id, input.meta);
    if (input.terms) links.set(post.id, input.terms);
  }
  for (const id of release.publish) {
    const post = await known(id);
    if (post && post.status !== 'trash') rows.set(id, { ...rows.get(id), status: 'publish', published_at: dayOf(post) });
  }
  for (const id of release.withdraw) if (await known(id)) rows.set(id, { ...rows.get(id), status: 'draft' });

  /** The table with some values of some rows replaced. */
  const patched = (table: string, names: string[], changes: Map<number, Row>): Shades[string] => {
    const params: Param[] = [];
    const list = names.map((name) => {
      const cases = [...changes].filter(([, row]) => Object.hasOwn(row, name));
      for (const [id, row] of cases) params.push(id, typeof row[name] === 'boolean' ? Number(row[name]) : (row[name] ?? null));
      return cases.length ? `CASE ${cases.map(() => 'WHEN id = ? THEN ?').join(' ')} ELSE ${name} END AS ${name}` : name;
    });
    return { sql: `SELECT ${list.join(', ')} FROM {${table}}`, params };
  };
  const shades: Shades = {};
  if (rows.size) shades.posts = patched('posts', columns, rows);
  if (fields.size) {
    const pairs = [...fields].flatMap(([id, values]) =>
      Object.entries(values).map(([name, value]) => [id, name, JSON.stringify(value ?? null)] as const),
    );
    shades.post_meta = {
      sql: [
        `SELECT post_id, name, value FROM {post_meta}${pairs.length ? ` WHERE NOT (${pairs.map(() => '(post_id = ? AND name = ?)').join(' OR ')})` : ''}`,
        ...pairs.map(() => 'SELECT id AS post_id, ? AS name, ? AS value FROM {posts} WHERE id = ?'),
      ].join(' UNION ALL '),
      params: [...pairs.flatMap(([id, name]) => [id, name]), ...pairs.flatMap(([id, name, value]) => [name, value, id])],
    };
  }
  if (links.size) {
    const groups = [...links].flatMap(([id, values]) => Object.entries(values).map(([name, list]) => [id, name, list] as const));
    const pairs = groups.flatMap(([id, , list]) => list.map((term) => [id, term] as const));
    shades.term_links = {
      sql: [
        `SELECT post_id, term_id FROM {term_links}${groups.length ? ` WHERE NOT (${groups.map(() => '(post_id = ? AND term_id IN (SELECT id FROM {terms} WHERE taxonomy = ?))').join(' OR ')})` : ''}`,
        ...pairs.map(() => 'SELECT p.id AS post_id, t.id AS term_id FROM {posts} p, {terms} t WHERE p.id = ? AND t.id = ?'),
      ].join(' UNION ALL '),
      params: [...groups.flatMap(([id, name]) => [id, name]), ...pairs.flat()],
    };
  }
  if (release.menus.length)
    shades.menus = patched(
      'menus',
      ['id', 'uuid', 'name', 'items'],
      new Map(release.menus.map((menu) => [menu.id, { name: menu.name, items: JSON.stringify(menu.items) }])),
    );
  return shades;
}
export const LOOK_COOKIE = 'pressa_release';
/** Reads the site as if the release were out. Nothing is written and visitors see no difference. */
export async function duringRelease<T>(release: Release, work: () => Promise<T>): Promise<T> {
  const shades = await shadesOf(release);
  return asIf(shades, () => withPlaces(placesAfter(release.menus), work));
}
/** The release somebody is looking at, when the cookie names one and they may see it. */
export async function releaseSeen(user: User | null, cookie: string | undefined): Promise<Release | null> {
  if (!cookie || !/^\d{1,9}$/.test(cookie) || !mayRelease(user)) return null;
  const release = await findRelease(Number(cookie));
  if (!release || release.state === 'done') return null;
  // A look at the site must not show drafts that this person may not open.
  for (const id of [...release.publish, ...release.withdraw, ...(await plansHeld(release.id)).map((plan) => plan.post_id)]) {
    const post = await findPost(id);
    if (post && !canEdit(user, post)) return null;
  }
  return release;
}
