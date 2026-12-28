import { beforeEach, describe, expect, it } from 'vitest';
import type { Field } from '../src/core/fields.ts';
import { count, get, run } from '../src/core/db.ts';
import {
  beHere,
  compareVersions,
  dropDraft,
  EditConflict,
  findDraft,
  isPlace,
  keepDraft,
  placeOf,
  pruneEditing,
  reconcile,
  versionsOf,
  whoIsHere,
  windowKey,
} from '../src/core/editing.ts';
import { blocksOf, compareText, mergeFields, mergeText } from '../src/core/merge.ts';
import {
  findPost,
  meta,
  restorePost,
  restoreRevision,
  savePost,
  StaleVersion,
  trashPost,
  type Post,
  type PostInput,
} from '../src/core/posts.ts';
import { Refusal, updateEntry, type Access } from '../src/core/service.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

const p = (...texts: string[]): string => texts.map((text) => `<p>${text}</p>`).join('');
describe('joining two changes of a text', () => {
  const base = p('one', 'two', 'three', 'four');
  it('keeps the exact text when it is cut into blocks', () => {
    for (const text of [base, `${p('a')}\n\n<h2>b</h2>  text <hr><img src="x">`, '', 'only text', '<div><p>in</p></div>\n'])
      expect(blocksOf(text).join('')).toBe(text);
  });
  it('takes changes of different blocks from both sides', () => {
    expect(mergeText(base, p('ONE', 'two', 'three', 'four'), p('one', 'two', 'three', 'FOUR'))).toEqual({
      value: p('ONE', 'two', 'three', 'FOUR'),
      clashes: [],
    });
    expect(mergeText(base, p('one', 'TWO', 'three', 'four'), p('one', 'two', 'THREE', 'four')).value).toBe(
      p('one', 'TWO', 'THREE', 'four'),
    );
    expect(mergeText(base, p('zero', 'one', 'two', 'three', 'four'), p('one', 'two', 'four', 'five')).value).toBe(
      p('zero', 'one', 'two', 'four', 'five'),
    );
  });
  it('asks when both changed the same block, or one changed what the other removed', () => {
    const both = mergeText(base, p('one', 'mine', 'three', 'four'), p('one', 'theirs', 'three', 'four'));
    expect(both.clashes).toEqual([{ key: 'content:1-2', mine: p('mine'), theirs: p('theirs') }]);
    expect(mergeText(base, p('one', 'mine', 'three', 'four'), p('one', 'three', 'four')).clashes).toHaveLength(1);
    const choose = (choice: 'mine' | 'theirs' | 'both') =>
      mergeText(base, p('one', 'mine', 'three', 'four'), p('one', 'theirs', 'three', 'four'), { 'content:1-2': choice });
    expect(choose('mine').value).toBe(p('one', 'mine', 'three', 'four'));
    expect(choose('theirs').value).toBe(p('one', 'theirs', 'three', 'four'));
    expect(choose('both').value).toBe(p('one', 'theirs', 'mine', 'three', 'four'));
    expect(mergeText(base, base, p('x')).value).toBe(p('x'));
  });
  it('keeps a block added right next to one changed by somebody else', () => {
    expect(mergeText(p('a', 'b'), p('x', 'a', 'b'), p('A', 'b'))).toEqual({ value: p('x', 'A', 'b'), clashes: [] });
    expect(mergeText(p('a', 'b'), p('a', 'x', 'b'), p('A', 'B'))).toEqual({ value: p('A', 'x', 'B'), clashes: [] });
    expect(mergeText(p('a', 'b', 'c'), p('X'), p('a', 'n', 'b', 'C')).clashes).toHaveLength(1);
  });
  it('asks about any difference without the common beginning, also about an emptied text', () => {
    expect(mergeText(null, p('old'), '').clashes).toHaveLength(1);
    expect(mergeFields(null, { a: 'x' }, { a: '' }).clashes).toHaveLength(1);
    expect(mergeFields({ n: null }, { n: 0 }, { n: 5 }).clashes).toHaveLength(1);
  });
  it('never loses a sentence without asking', () => {
    let seed = 7;
    const random = (limit: number): number => (seed = (seed * 48271) % 2147483647) % limit;
    const change = (list: string[], mark: string): string[] => {
      const copy = [...list];
      for (let step = 0; step < 1 + random(4); step++) {
        const at = random(copy.length + 1);
        if (random(3) === 0) copy.splice(at, 0, `${mark}${step} new`);
        else if (copy[at]) copy[at] = `${copy[at]} ${mark}${step}`;
      }
      return copy;
    };
    for (let round = 0; round < 600; round++) {
      const start = Array.from({ length: random(9) }, (_, index) => `s${index}`);
      const [mine, theirs] = [change(start, 'm'), change(start, 't')];
      const { value, clashes } = mergeText(p(...start), p(...mine), p(...theirs));
      const seen = value + clashes.map((clash) => clash.mine + clash.theirs).join('');
      for (const block of [...mine, ...theirs])
        if (!start.includes(block)) expect(seen, JSON.stringify({ start, mine, theirs })).toContain(`<p>${block}</p>`);
    }
  });
  it('shows what came and went, without markup from the text', () => {
    const { html, changes } = compareText(p('same', 'old word here'), p('same', 'new word here', '&lt;b&gt;'));
    expect(changes).toBe(2);
    expect(html).toContain('<del>old</del><ins>new</ins> word here');
    expect(html).toContain('<ins>&lt;b&gt;</ins>');
    expect(compareText('<p class="a">x</p>', '<p>x</p>').html).toContain('<em>');
  });
});

describe('several people in one entry', () => {
  let anna: User;
  let jan: User;
  let post: Post;
  const edit = (change: PostInput): PostInput => ({
    title: 'Title',
    slug: 'title',
    status: 'draft',
    excerpt: '',
    content: p('one', 'two', 'three'),
    terms: { category: [] },
    meta: { price: 1 },
    ...change,
  });
  const save = async (user: User, seen: number, change: PostInput, options = {}): Promise<Post> => {
    const now = (await findPost(post.id))!;
    return savePost(await reconcile(edit(change), now, seen, options), post.id, user.id, now.version);
  };
  beforeEach(async () => {
    await freshSite();
    anna = await account('anna', 'editor');
    jan = await account('jan', 'editor');
    post = await savePost({ type: 'post', ...edit({}) }, undefined, anna.id);
  });
  it('raises the number with every save and refuses one made from an older version', async () => {
    expect(post.version).toBe(1);
    expect((await savePost({ title: 'A' }, post.id, anna.id, 1)).version).toBe(2);
    await expect(savePost({ title: 'B' }, post.id, jan.id, 1)).rejects.toThrow(StaleVersion);
    expect((await findPost(post.id))!.title).toBe('A');
  });
  it('lets only one of many simultaneous saves win, and loses none of those without a number', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, (_, index) => savePost({ title: `T${index}` }, post.id, anna.id, 1)),
    );
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    await Promise.all([savePost({ excerpt: 'short' }, post.id, anna.id), savePost({ password: 'secret' }, post.id, jan.id)]);
    expect(await findPost(post.id)).toMatchObject({ excerpt: 'short', password: 'secret', version: 4 });
  });
  it('joins changes of different parts', async () => {
    await save(anna, 1, { content: p('ONE', 'two', 'three'), meta: { price: 5 } });
    const saved = await save(jan, 1, { title: 'Better', content: p('one', 'two', 'THREE') });
    expect(saved).toMatchObject({ title: 'Better', content: p('ONE', 'two', 'THREE'), version: 3, editor_id: jan.id });
    expect((await meta(post.id)).price).toBe(5);
  });
  it('asks about parts changed by both and accepts the answer only for the version it was given for', async () => {
    await save(anna, 1, { title: 'Hers', content: p('one', 'hers', 'three') });
    const conflict = await save(jan, 1, { title: 'His', content: p('one', 'his', 'three') }).catch((error) => error as EditConflict);
    expect(conflict).toBeInstanceOf(EditConflict);
    expect(conflict).toMatchObject({
      version: 2,
      by: 'anna',
      items: [
        { key: 'title', mine: 'His', theirs: 'Hers' },
        { key: 'content:1-2', mine: 'his', theirs: 'hers', text: true },
      ],
    });
    const choices = { title: 'theirs', 'content:1-2': 'both' };
    const change = { title: 'His', content: p('one', 'his', 'three') };
    expect(await save(jan, 1, change, { choices, against: 2 })).toMatchObject({ title: 'Hers', content: p('one', 'hers', 'his', 'three') });
    await expect(save(jan, 1, change, { choices, against: 2 })).rejects.toThrow(EditConflict);
  });
  it('asks about everything when the common beginning is gone', async () => {
    await save(anna, 1, { content: p('hers') });
    await run('DELETE FROM {revisions}');
    await expect(save(jan, 1, { content: p('his') })).rejects.toThrow(EditConflict);
  });
  it('keeps the date and the state of an entry nobody touched', async () => {
    const live = await savePost({ status: 'publish', published_at: '2026-01-02T03:04:05.678Z' }, post.id, anna.id);
    await savePost({ title: 'New title' }, post.id, anna.id);
    const saved = await savePost(
      await reconcile(
        edit({ status: 'publish', published_at: '2026-01-02T03:04:00.000Z', excerpt: 'x' }),
        (await findPost(post.id))!,
        live.version,
      ),
      post.id,
      jan.id,
    );
    expect(saved).toMatchObject({ title: 'New title', excerpt: 'x', published_at: '2026-01-02T03:04:05.678Z' });
  });
  it('does not bring an entry back from the trash with an old form', async () => {
    const live = await savePost({ status: 'publish' }, post.id, anna.id);
    await trashPost(post.id);
    await expect(savePost({ status: 'publish' }, post.id, jan.id, live.version)).rejects.toThrow(StaleVersion);
    await restorePost(post.id);
    expect(await save(jan, live.version, { status: 'publish', published_at: live.published_at, title: 'Later' })).toMatchObject({
      status: 'draft',
      title: 'Later',
    });
  });
  it('hides secrets inside of rows and of fields that are gone', async () => {
    const rows: Field = {
      name: 'rows',
      label: 'Rows',
      type: 'flexible',
      layouts: [
        {
          name: 'a',
          label: 'A',
          fields: [
            { name: 'key', label: 'Key', type: 'secret' },
            { name: 'name', label: 'Name', type: 'text' },
          ],
        },
      ],
    };
    await savePost({ meta: { rows: [{ _layout: 'a', key: 'enc:abc', name: 'visible' }], gone: 'enc:def' } }, post.id, anna.id);
    const [, old] = await versionsOf((await findPost(post.id))!);
    const text = JSON.stringify(await compareVersions((await findPost(post.id))!, old.id, 0, [rows]));
    expect(text).toContain('visible');
    expect(text).not.toMatch(/enc:/);
  });
  it('tells who else is here, for a moment', async () => {
    await beHere(anna, post, true);
    const seen = await beHere(jan, post, false);
    expect(seen.people).toMatchObject([{ name: 'anna' }]);
    expect(seen.people[0].changed).toBeTruthy();
    await run('UPDATE {presence} SET seen_at = ?', '2020-01-01T00:00:00.000Z');
    expect((await whoIsHere(jan, post)).people).toEqual([]);
  });
  it('keeps unsaved work of each person apart and without the password', async () => {
    const home = placeOf('post', post, 0, 'pl');
    const place = `${home}/${windowKey()}`;
    await keepDraft(anna, place, post, 1, [
      ['title', 'first'],
      ['password', 'secret'],
      ['_action', 'save'],
    ]);
    await keepDraft(anna, place, post, 1, [['title', 'second']]);
    expect(await findDraft(jan, home)).toBeNull();
    expect((await findDraft(anna, home))!.form).toEqual([['title', 'second']]);
    expect(await count("SELECT COUNT(*) FROM {drafts} WHERE data LIKE '%secret%'")).toBe(0);
    await expect(keepDraft(anna, place, post, 1, { title: 'x' })).rejects.toThrow();
    expect([isPlace(place), isPlace('post/new-0-pl/0123456789'), isPlace('nothing/1/0123456789'), isPlace('post/../1')]).toEqual([
      true,
      true,
      false,
      false,
    ]);
    const other = `${home}/${windowKey()}`;
    await keepDraft(anna, other, post, 1, [['title', 'second window']]);
    await dropDraft(anna, other);
    expect((await findDraft(anna, home))!.form).toEqual([['title', 'second']]);
    await dropDraft(anna, place);
    expect(await findDraft(anna, home)).toBeNull();
    await keepDraft(anna, place, post, 1, []);
    await run('UPDATE {drafts} SET updated_at = ?', '2020-01-01T00:00:00.000Z');
    expect(await pruneEditing()).toBe(1);
  });
  it('compares versions and names the person behind each', async () => {
    await savePost({ content: p('one', 'changed', 'three'), password: 'secret', status: 'pending' }, post.id, jan.id);
    const list = await versionsOf((await findPost(post.id))!);
    expect(list).toMatchObject([
      { id: 0, version: 2, author: 'jan', current: true },
      { version: 1, author: 'anna' },
    ]);
    const result = (await compareVersions((await findPost(post.id))!, list[1].id, 0, []))!;
    expect(result.html).toContain('<del>two</del><ins>changed</ins>');
    expect(result.settings.map((item) => item.name)).toEqual(expect.arrayContaining(['Status', 'Hasło do treści']));
    expect(JSON.stringify(result)).not.toContain('secret');
    await restoreRevision(post.id, list[1].id, anna.id);
    expect(await findPost(post.id)).toMatchObject({ content: post.content, version: 3 });
    expect(await compareVersions(post, 9999, 0, [])).toBeNull();
  });
  it('is refused through the interfaces too', async () => {
    const access: Access = { user: anna, writes: true, via: 'API', address: '' };
    await updateEntry(access, 'post', post.id, { title: 'New', version: 1 });
    const error = await updateEntry(access, 'post', post.id, { title: 'Old', version: 1 }).catch((reason) => reason as Refusal);
    expect(error).toMatchObject({ status: 409 });
    await expect(updateEntry(access, 'post', post.id, { title: 'x', version: 'one' })).rejects.toMatchObject({ status: 422 });
    expect((await get('SELECT title FROM {posts} WHERE id = ?', post.id))!.title).toBe('New');
  });
});
