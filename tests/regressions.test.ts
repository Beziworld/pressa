import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addComment, deleteComment, listComments, setCommentStatus } from '../src/core/comments.ts';
import { compareConfig, exportConfig, importConfig } from '../src/core/config.ts';
import { all, count, get, insert, run, update } from '../src/core/db.ts';
import { addAction, addFilter, removeOwner } from '../src/core/hooks.ts';
import { isTest, encrypt, option, setOption } from '../src/core/options.ts';
import { deletePost, findPost, formatDate, savePost, saveTerm, trashPost, type Post } from '../src/core/posts.ts';
import { sendMail, listMail, pruneMail, retryMail } from '../src/core/mail.ts';
import { listMedia } from '../src/core/media.ts';
import { menus, saveMenu } from '../src/core/menus.ts';
import { erasePerson } from '../src/core/privacy.ts';
import { exportContent, importContent, planImport } from '../src/core/transfer.ts';
import { roles } from '../src/core/roles.ts';
import { emptyTrash } from '../src/core/trash.ts';
import { dataOf, localLinks } from '../src/core/util.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
const entry = (data: object): Promise<Post> =>
  savePost({ type: 'post', status: 'publish', content: '', author_id: admin.id, ...data }, undefined, admin.id);
const silent = async <T>(work: () => Promise<T>): Promise<T> => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    return await work();
  } finally {
    spy.mockRestore();
  }
};
beforeEach(async () => {
  removeOwner('test');
  await freshSite();
  admin = await account('admin', 'administrator');
});

describe('content packages', () => {
  it('do not go back to an older version on their own', async () => {
    const post = await entry({ title: 'One' });
    const first = await exportContent([post.id]);
    await savePost({ title: 'Two' }, post.id, admin.id);
    await update('posts', post.id, { updated_at: '2090-01-01T00:00:00.000Z' });
    const second = await exportContent([post.id]);
    await run('DELETE FROM {posts}');
    await importContent(first, admin.id);
    await importContent(second, admin.id);
    expect(await importContent(first, admin.id)).toMatchObject({ changed: 0, skipped: 1 });
    expect((await get('SELECT title FROM {posts}'))!.title).toBe('Two');
  });
  it('bring what blocks need, and nothing for entries that stay out', async () => {
    const term = await saveTerm({ taxonomy: 'category', name: 'Elsewhere' });
    const post = await entry({
      title: 'List',
      content: `<div class="block-dynamic" data-block="posts" data-attrs="{&quot;category&quot;:${term}}"></div>`,
    });
    const archive = await exportContent([post.id]);
    await run('DELETE FROM {terms}');
    await importContent(archive, admin.id);
    expect(await count('SELECT COUNT(*) FROM {terms}')).toBe(0);
    await run('DELETE FROM {posts}');
    await importContent(archive, admin.id);
    const id = (await get("SELECT id FROM {terms} WHERE slug = 'elsewhere'"))!.id;
    expect((await get('SELECT content FROM {posts}'))!.content).toContain(`&quot;category&quot;:${id}`);
  });
  it('carry language, author and any name of a field', async () => {
    await setOption('languages', ['en']);
    const ola = await account('ola', 'editor');
    const post = await entry({ title: 'A', meta: { '3d_model': 'x', 'Old-Key': 'y' } });
    await savePost({ language: 'en', author_id: ola.id }, post.id, admin.id);
    await update('posts', post.id, { updated_at: '2090-01-01T00:00:00.000Z' });
    const archive = await exportContent([post.id]);
    await run("UPDATE {posts} SET language = 'pl', author_id = ?, updated_at = '2020-01-01T00:00:00.000Z'", admin.id);
    expect((await planImport(archive))[0].fate).toBe('update');
    await importContent(archive, admin.id);
    expect(await findPost(post.id)).toMatchObject({ language: 'en', author_id: ola.id });
  });
  it('announce nothing when the import is taken back', async () => {
    const [one, two] = [await entry({ title: 'One' }), await entry({ title: 'Two' })];
    const archive = await exportContent([one.id, two.id]);
    await run('DELETE FROM {posts}');
    const heard = vi.fn();
    addAction('post.published', heard, 10, 'test');
    addFilter(
      'post.data',
      (data) => {
        if (data.title === 'Two')
          (((data as any).type = undefined),
            Object.defineProperty(data, 'content', {
              get() {
                throw new Error('stop');
              },
            }));
        return data;
      },
      10,
      'test',
    );
    await expect(silent(() => importContent(archive, admin.id))).rejects.toThrow();
    expect(heard).not.toHaveBeenCalled();
    expect(await count('SELECT COUNT(*) FROM {posts}')).toBe(0);
    removeOwner('test');
    addAction('post.published', heard, 10, 'test');
    await importContent(archive, admin.id);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe('settings from files', () => {
  it('never erase a secret saved here', async () => {
    await setOption('plugin_smtp', { host: 'mail', password: '' });
    await setOption('plugin_webhooks', { hooks: [{ url: 'https://b.example', secret: encrypt('b') }] });
    const files = await exportConfig();
    const [smtp, a, b] = [encrypt('here'), encrypt('a'), encrypt('b')];
    await setOption('plugin_smtp', { host: 'mail', password: smtp });
    await setOption('plugin_webhooks', {
      hooks: [
        { url: 'https://a.example', secret: a },
        { url: 'https://b.example', secret: b },
      ],
    });
    await setOption('plugin_other', { key: a });
    await importConfig(files);
    expect(option<any>('plugin_smtp', {}).password).toBe(smtp);
    expect(option<any>('plugin_other', {}).key).toBe(a);
    // The row is matched by its address, so the secret of the first one does not go to the second.
    expect(option<any>('plugin_webhooks', {}).hooks).toEqual([{ url: 'https://b.example', secret: b }]);
    expect(await compareConfig(files)).toEqual([]);
  });
  it('refuse what the panel would refuse', async () => {
    const { settings } = await exportConfig();
    for (const bad of [
      { timezone: 'Nowhere/City' },
      { permalink: '/x/' },
      { default_role: 'administrator' },
      { default_role: 'nobody' },
      { category_base: 'tag' },
    ])
      await expect(importConfig({ settings: { ...dataOf(settings), ...bad } }), JSON.stringify(bad)).rejects.toThrow();
    await expect(importConfig({ roles: { boss: { label: 'Boss', caps: ['*'] } } })).rejects.toThrow();
    await expect(
      importConfig({ settings: { default_role: 'helper' }, roles: { helper: { label: 'Helper', caps: ['manage_options'] } } }),
    ).rejects.toThrow();
    expect(option('default_role')).toBe('subscriber');
    expect(() => formatDate('2026-01-01T00:00:00.000Z')).not.toThrow();
  });
  it('keep languages that content uses', async () => {
    await entry({ title: 'Po polsku' });
    await importConfig({ settings: { language: 'en', languages: [] } });
    expect(option('languages')).toEqual(['pl']);
    expect((await get('SELECT language FROM {posts}'))!.language).toBe('pl');
  });
  it('see twins and a changed order', async () => {
    await saveMenu('Same', []);
    await saveMenu('Same', []);
    const files = await exportConfig();
    const second = (await menus())[1];
    await saveMenu('Same', [{ kind: 'url', url: '/a/', label: 'A', depth: 0 }], second.id);
    expect((await compareConfig(files)).length).toBeGreaterThan(0);
    const fields = [
      { name: 'a', label: 'A', type: 'text' },
      { name: 'b', label: 'B', type: 'text' },
    ];
    const group = { name: 'g', title: 'G', active: 1, position: 0, location: [] };
    await insert('field_groups', { ...group, fields: JSON.stringify(fields) });
    const before = await exportConfig();
    await run('UPDATE {field_groups} SET fields = ?', JSON.stringify(fields.toReversed()));
    expect(await compareConfig({ content: before.content })).toMatchObject([{ path: 'field_groups[g].fields[]' }]);
  });
});

describe('trash', () => {
  const old = '2020-01-01T00:00:00.000Z';
  it('spares what was restored while it was being emptied', async () => {
    const [one, two] = [await entry({ title: 'One' }), await entry({ title: 'Two' })];
    for (const { id } of [one, two]) await trashPost(id);
    addAction('post.deleted', () => run("UPDATE {posts} SET status = 'draft' WHERE id != ?", 0).then(() => undefined), 10, 'test');
    expect(await emptyTrash()).toBe(1);
    expect(await count('SELECT COUNT(*) FROM {posts}')).toBe(1);
    expect(await deletePost(999)).toBe(false);
  });
  it('keeps answers to a deleted comment', async () => {
    await setOption('comments_moderation', false);
    const post = await entry({ title: 'Talk' });
    const say = (parent: number | null) =>
      addComment(post, { author: 'Ola', email: 'ola@example.com', url: '', content: 'Hello', parent_id: parent }, null);
    const [first, second] = [await say(null), null as any];
    const answer = await say(first.id);
    const deeper = await say(answer.id);
    await setCommentStatus(answer.id, 'trash');
    await run('UPDATE {comments} SET trashed_at = ? WHERE id = ?', old, answer.id);
    expect(await emptyTrash()).toBe(1);
    expect(await all('SELECT id, parent_id FROM {comments} ORDER BY id')).toEqual([
      { id: first.id, parent_id: null },
      { id: deeper.id, parent_id: first.id },
    ]);
    await deleteComment(first.id);
    expect(await all('SELECT parent_id FROM {comments}')).toEqual([{ parent_id: null }]);
    expect(second).toBeNull();
  });
});

describe('mail', () => {
  const send = vi.fn(async () => undefined);
  const message = { to: 'joann@example.org', subject: 'Hi', html: '<p>x</p>' };
  beforeEach(() => {
    send.mockClear();
    addFilter('mail.transport', () => ({ name: 't', send }), 10, 'test');
  });
  it('is erased by the whole address only', async () => {
    await setOption('admin_email', 'ann@example.org');
    await sendMail(message);
    await sendMail({ ...message, to: 'boss@example.org', html: '<p>From: ann@example.org</p>' });
    await erasePerson('ann@example.org');
    expect((await listMail({})).items.map((item) => item.recipient)).toEqual(['joann@example.org']);
  });
  it('waits in the queue longer than the log lasts', async () => {
    await insert('mail_log', {
      recipient: 'a',
      subject: 's',
      status: 'retry',
      error: '',
      body: JSON.stringify(message),
      attempts: 1,
      next_at: '2020-01-01',
      created_at: '2020-01-01',
      updated_at: '2020-01-01',
    });
    await insert('mail_log', {
      recipient: 'a',
      subject: 's',
      status: 'sent',
      error: '',
      body: '',
      created_at: '2020-01-01',
      updated_at: '2020-01-01',
    });
    expect(await pruneMail()).toBe(1);
    await setOption('environment', 'test');
    await retryMail();
    expect(send).not.toHaveBeenCalled();
    expect((await listMail({})).items[0].status).toBe('held');
    expect(isTest()).toBe(true);
  });
});

it('does not turn an own address into a foreign one', () =>
  expect(localLinks('<a href="https://example.com//news/report">', 'https://example.com')).toBe('<a href="/news/report">'));
it('counts simultaneous comments', async () => {
  await setOption('comments_per_hour', 1);
  const post = await entry({ title: 'Talk' });
  const results = await Promise.allSettled(
    Array.from({ length: 4 }, () =>
      addComment(post, { author: 'Ola', email: 'ola@example.com', url: '', content: 'Hello', parent_id: null }, null, '1.1.1.1'),
    ),
  );
  expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
});

it('gives an empty page for a number of a page no database takes, and a whole one for a broken number', async () => {
  for (const page of [1e300, Infinity, 2 ** 60]) {
    expect((await listMedia({ page })).items).toEqual([]);
    expect((await listComments('all', page)).items).toEqual([]);
  }
  await expect(listMedia({ page: 1.51 })).resolves.toBeTruthy();
});
it('saves an entry with a huge position and picture, and gives it back', async () => {
  const post = await entry({ type: 'page', title: 'Huge', position: 1e300, featured_id: 2 ** 60 });
  expect(await findPost(post.id)).toMatchObject({ position: 2 ** 31 - 1, featured_id: null });
});
it('says plainly that an author does not exist', async () => {
  await expect(entry({ title: 'Nobody', author_id: 4040 })).rejects.toThrow('Nie ma takiego konta.');
});
it('takes no name of an object of the language for a role or a state', async () => {
  expect(roles().constructor).toBeUndefined();
  await expect(account('odd', 'constructor' as never)).rejects.toThrow('Nieznana rola.');
  expect((await listComments('constructor')).items).toEqual([]);
  const post = await entry({ title: 'Talk' });
  await addComment(post, { author: 'Ola', email: 'ola@example.com', url: '', content: 'Hello', parent_id: null }, null, '1.1.1.1');
  expect((await listComments('constructor')).items).toHaveLength(1);
});
