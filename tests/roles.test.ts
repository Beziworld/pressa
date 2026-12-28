import { beforeAll, describe, expect, it } from 'vitest';
import { canCreate, canDelete, canEdit, editable, isWriter } from '../src/core/access.ts';
import { all } from '../src/core/db.ts';
import { savePost, type Post } from '../src/core/posts.ts';
import { covers, deleteRole, holds, outranks, resetRole, roles, saveRole } from '../src/core/roles.ts';
import { findUser, type User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
let author: User;
beforeAll(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
  author = await account('author', 'author');
});

describe('permissions', () => {
  it('reads wildcards per action', () => {
    expect(covers(['*'], 'anything')).toBe(true);
    expect(covers(['edit.*'], 'edit.page')).toBe(true);
    expect(covers(['edit.*'], 'publish.page')).toBe(false);
    expect(covers(['edit.post'], 'edit.page')).toBe(false);
  });
  it('gives nothing to an unknown role', () => {
    expect(holds('ghost', 'edit.post')).toBe(false);
    expect(holds(undefined, 'edit.post')).toBe(false);
  });
  it('keeps authors away from entries of others', async () => {
    const own = await savePost({ type: 'post', title: 'Own', content: '', status: 'draft', author_id: author.id }, undefined, author.id);
    const other = await savePost({ type: 'post', title: 'Other', content: '', status: 'draft', author_id: admin.id }, undefined, admin.id);
    expect(canEdit(author, own)).toBe(true);
    expect(canEdit(author, other)).toBe(false);
    expect(canDelete(author, other)).toBe(false);
    expect(canEdit(admin, own)).toBe(true);
    expect(canEdit(null, own)).toBe(false);
  });
});

describe('role management', () => {
  it('creates, changes and deletes a role with its accounts', async () => {
    const key = await saveRole('administrator', 'Proofreader', ['edit.post', 'others.post', 'no-such-permission']);
    expect(roles()[key].caps).toEqual(['edit.post', 'others.post']);
    const user = await account('proof', key);
    expect(isWriter(user)).toBe(true);
    expect(canCreate(user, 'page')).toBe(false);
    await deleteRole('administrator', key, 'author');
    expect((await findUser(user.id))!.role).toBe('author');
  });
  it('refuses escalation', async () => {
    const manager = await saveRole('administrator', 'Manager', ['edit.post', 'manage_users', 'manage_roles']);
    await expect(saveRole(manager, 'Manager', ['*'], manager)).rejects.toThrow();
    await expect(saveRole(manager, 'Helper', ['edit.post', 'manage_options'])).rejects.toThrow();
    await expect(saveRole(manager, 'Administrator', [], 'administrator')).rejects.toThrow();
    await expect(resetRole(manager, 'editor')).rejects.toThrow();
    expect(outranks(manager, 'administrator')).toBe(false);
    expect(outranks('administrator', manager)).toBe(true);
  });
});

describe('lists of what an account may open', () => {
  it('follow the same rule as the editor, for every role and type', async () => {
    const role = await saveRole('administrator', 'Mixed', ['edit.post', 'others.post', 'publish.post', 'edit.page']);
    const mixed = await account('mixed', role);
    for (const type of ['post', 'page'])
      for (const status of ['draft', 'publish', 'private'] as const)
        for (const owner of [admin, author, mixed])
          await savePost({ type, status, title: `${type} ${status}`, author_id: owner.id }, undefined, owner.id);
    const every = await all<Post>('SELECT * FROM {posts}');
    for (const user of [admin, author, mixed, await account('reader', 'subscriber'), await account('helper', 'contributor')]) {
      const { sql, values } = editable(user);
      const listed = (await all<Post>(`SELECT * FROM {posts} WHERE ${sql}`, ...values)).map((post) => post.id).sort();
      expect(listed, user.role).toEqual(
        every
          .filter((post) => canEdit(user, post))
          .map((post) => post.id)
          .sort(),
      );
    }
    expect(
      (await all('SELECT p.id FROM {posts} p WHERE ' + editable(mixed, 'p').sql, ...editable(mixed, 'p').values)).length,
    ).toBeGreaterThan(0);
  });
});
