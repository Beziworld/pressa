import { beforeEach, describe, expect, it } from 'vitest';
import { dismissNotice, noticesFor } from '../src/core/notices.ts';
import { apiFor, stopPlugin } from '../src/core/plugins.ts';
import { account, freshSite } from './setup.ts';

beforeEach(freshSite);
describe('notices of plugins', () => {
  const api = apiFor('demo');
  it('are plain, single and only for people who manage plugins', async () => {
    const admin = await account('admin', 'administrator');
    for (const bad of [{ type: 'ad', text: 'x' }, { type: 'info', text: '<b>Buy</b>' }, { type: 'info', text: 'Visit https://shop.example' }, { type: 'info', text: 'x'.repeat(201) }, { type: 'info', text: '' }, { type: 'info', text: 'x', link: { screen: 'https://a', label: 'Go' } }]) expect(() => api.notice(bad as never), JSON.stringify(bad)).toThrow();
    api.notice({ type: 'info', text: 'First' });
    api.notice({ type: 'warning', text: 'Key expires', link: { screen: 'settings', label: 'Change' } });
    expect(noticesFor(admin)).toMatchObject([{ plugin: 'demo', type: 'warning', text: 'Key expires', url: '/admin/plugins/demo' }]);
    expect(noticesFor(await account('eddie', 'editor'))).toEqual([]);
  });
  it('stay closed for the person who closed them until the text changes', async () => {
    const [one, two] = [await account('one', 'administrator'), await account('two', 'administrator')];
    api.notice({ type: 'info', text: 'News' });
    await dismissNotice(one, 'demo');
    expect(noticesFor(one)).toEqual([]);
    expect(noticesFor(two)).toHaveLength(1);
    api.notice({ type: 'info', text: 'Other news' });
    expect(noticesFor(one)).toHaveLength(1);
    stopPlugin('demo');
    expect(noticesFor(one)).toEqual([]);
  });
});
