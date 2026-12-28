import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderBlock } from '../src/core/blocks.ts';
import { addAction, addFilter, applyFilters, doAction, removeOwner } from '../src/core/hooks.ts';
import { option, setOption } from '../src/core/options.ts';
import { isMuted, noteUse, takeUses, withoutPlugins } from '../src/core/permissions.ts';
import { idleDays, keepUses, pluginClashes } from '../src/core/plugin-use.ts';
import { apiFor, pluginRoute, screens, stopPlugin, syncPlugins } from '../src/core/plugins.ts';
import { doShortcodes } from '../src/core/shortcodes.ts';
import { freshSite } from './setup.ts';

const DAY = 864e5;
beforeEach(async () => {
  await freshSite();
  for (const slug of ['forms', 'smtp', 'backup', 'limit-login', 'fields']) stopPlugin(slug);
  takeUses();
  await setOption('active_plugins', ['forms', 'smtp']);
  syncPlugins();
});
afterEach(async () => {
  removeOwner('forms-test');
  await setOption('active_plugins', []);
  syncPlugins();
});

it('switches a plugin off for one request and leaves the others alone', async () => {
  expect(await doShortcodes('[formularz id="kontakt"]')).toContain('<form');
  await withoutPlugins(['forms'], async () => {
    expect(isMuted('forms')).toBe(true);
    expect(await doShortcodes('[formularz id="kontakt"]')).toBe('[formularz id="kontakt"]');
    expect(await renderBlock('form', { form: 'kontakt' }, null)).toBe('');
    expect(screens().some((screen) => screen.plugin === 'forms')).toBe(false);
    expect(pluginRoute('forms/send')).toBeUndefined();
  });
  expect(pluginRoute('forms/send')).toBeTypeOf('function');
});
it('never takes the protection of the sign-in away', async () => {
  const seen = vi.fn();
  addFilter('login.allowed', () => 'Too many', 10, 'forms-test');
  addFilter('robots', () => 'changed', 10, 'forms-test');
  addAction('user.login_failed', seen, 10, 'forms-test');
  await withoutPlugins(['forms-test'], async () => {
    expect(await applyFilters('login.allowed', null, 'a', 'b')).toBe('Too many');
    expect(await applyFilters('robots', 'as it was')).toBe('as it was');
    await doAction('user.login_failed', 'a', 'b');
  });
  expect(seen).toHaveBeenCalledOnce();
});
it('points out a plugin that has done nothing for long, and only then', async () => {
  const start = Date.now();
  await keepUses(start);
  expect(idleDays('forms', start + 59 * DAY)).toBe(0);
  expect(idleDays('forms', start + 61 * DAY)).toBe(61);
  expect(idleDays('backup', start + 90 * DAY)).toBe(0);
  await doShortcodes('[formularz id="kontakt"]');
  await keepUses(start);
  expect(option('plugin_use', {} as any).forms.last).toBeTruthy();
  noteUse('core');
  expect(takeUses().size).toBe(0);
  await setOption('active_plugins', ['smtp']);
  await keepUses(start);
  expect(Object.keys(option('plugin_use', {}))).toEqual(['smtp']);
});
it('names plugins that take the same place', () => {
  expect(pluginClashes()).toEqual([]);
  apiFor('backup').addShortcode('formularz', () => 'mine');
  apiFor('backup').addFilter('mail.transport', (value) => value);
  expect(pluginClashes().map((clash) => clash.slugs.sort())).toEqual([
    ['backup', 'smtp'],
    ['backup', 'forms'],
  ]);
  stopPlugin('backup');
  expect(pluginClashes()).toEqual([]);
});
