import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addAction, addFilter, applyFilters, doAction, hasFilter, removeAction, removeFilter, removeOwner } from '../src/core/hooks.ts';
import { permalink, queryPosts, savePost } from '../src/core/posts.ts';
import { account, freshSite } from './setup.ts';

beforeEach(() => removeOwner('test'));
describe('hooks', () => {
  it('runs by priority and passes the value on', async () => {
    addFilter('test:value', (value) => `${value}b`, 20, 'test');
    addFilter('test:value', async (value, extra) => `${value}a${extra}`, 5, 'test');
    expect(await applyFilters('test:value', '-', '!')).toBe('-a!b');
  });
  it('removes one listener or all', async () => {
    const run = vi.fn();
    addAction('test:event', run, 10, 'test');
    removeAction('test:event', run);
    await doAction('test:event');
    expect(run).not.toHaveBeenCalled();
    addFilter('test:value', () => 1, 10, 'test');
    expect(hasFilter('test:value')).toBe(true);
    removeFilter('test:value');
    expect(hasFilter('test:value')).toBe(false);
  });
  it('keeps the site running when a listener fails', async () => {
    const silent = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    addFilter(
      'test:value',
      () => {
        throw new Error('broken');
      },
      10,
      'test',
    );
    expect(await applyFilters('test:value', 'kept')).toBe('kept');
    silent.mockRestore();
  });
  it('lets plugins change saving, lists and addresses', async () => {
    await freshSite();
    const { id } = await account('admin', 'administrator');
    addFilter('post.data', (data) => ({ ...data, title: data.title?.toUpperCase(), content: '<p>x</p><script>x()</script>' }), 10, 'test');
    const post = await savePost({ type: 'post', status: 'publish', title: 'loud', author_id: id }, undefined, id);
    expect(post.title).toBe('LOUD');
    expect(post.content).not.toContain('script');
    addFilter('query.args', (args) => ({ ...args, search: 'nothing' }), 10, 'test');
    expect((await queryPosts({ type: 'post' })).total).toBe(0);
    addFilter('permalink', (address) => `/x${address}`, 10, 'test');
    expect(await permalink(post)).toBe('/x/loud/');
  });
});
