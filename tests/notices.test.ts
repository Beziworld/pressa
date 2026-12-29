import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { notesFor } from '../src/core/updates.ts';
import { beforeEach, describe, expect, it } from 'vitest';
import { dismissNotice, noticesFor } from '../src/core/notices.ts';
import { apiFor, stopPlugin } from '../src/core/plugins.ts';
import { account, freshSite } from './setup.ts';

beforeEach(freshSite);
describe('notices of plugins', () => {
  const api = apiFor('demo');
  it('are plain, single and only for people who manage plugins', async () => {
    const admin = await account('admin', 'administrator');
    for (const bad of [
      { type: 'ad', text: 'x' },
      { type: 'info', text: '<b>Buy</b>' },
      { type: 'info', text: 'Visit https://shop.example' },
      { type: 'info', text: 'x'.repeat(201) },
      { type: 'info', text: '' },
      { type: 'info', text: 'x', link: { screen: 'https://a', label: 'Go' } },
    ])
      expect(() => api.notice(bad as never), JSON.stringify(bad)).toThrow();
    api.notice({ type: 'info', text: 'First' });
    api.notice({ type: 'warning', text: 'Key expires', link: { screen: 'settings', label: 'Change' } });
    expect(noticesFor(admin)).toMatchObject([{ plugin: 'demo', type: 'warning', text: 'Key expires', url: '/admin/plugins/demo' }]);
    expect(noticesFor(await account('eddie', 'editor'))).toEqual([]);
  });
  it('speak the language of the reader and take values from outside safely', async () => {
    const admin = await account('admin', 'administrator');
    const text = 'Poczta idzie przez usługę zapasową, bo pierwsza nie działa: {reason}';
    api.notice({ type: 'warning', text, values: { reason: `<b>535</b> see https://mail.example/help ${'x'.repeat(400)}` } });
    const [notice] = noticesFor(admin);
    expect(notice.text).toContain('b 535 /b see xxx');
    expect(notice.text).not.toMatch(/[<>]|https/);
    expect(notice.text.length).toBeLessThan(300);
    await dismissNotice(admin, 'demo');
    api.notice({ type: 'warning', text, values: { reason: 'other' } });
    expect(noticesFor(admin)[0].text).toContain('other');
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

describe('release notes', () => {
  it('come from the changelog and are shown in the language of the account', () => {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
    const notes = execFileSync(process.execPath, ['--no-warnings', 'scripts/changelog.ts', version], { encoding: 'utf8' });
    const parts = ['pl', 'en', 'de', 'fr'].map((code) => notesFor(notes, code));
    expect(new Set(parts).size).toBe(3);
    expect(parts[3]).toBe(parts[1]);
    for (const part of parts) expect(part.split('\n').every((line) => line.startsWith('- '))).toBe(true);
    expect(notesFor('**Full Changelog**: x', 'pl')).toBe('**Full Changelog**: x');
    expect(() => execFileSync(process.execPath, ['--no-warnings', 'scripts/changelog.ts', '9.9.9'], { stdio: 'pipe' })).toThrow();
  });
});
