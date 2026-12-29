import { beforeEach, expect, it } from 'vitest';
import { setOption } from '../src/core/options.ts';
import { noteBlocked } from '../src/core/scripts.ts';
import { panelPolicy, panelScript, panelTrial, policyWarning, scriptKey } from '../src/core/panel-scripts.ts';
import { findPlugin } from '../src/core/plugins.ts';
import { duringVisit } from '../src/core/visit.ts';
import { complete, secure } from '../src/steps/finish.ts';
import { freshSite } from './setup.ts';

const visit = <T>(work: () => T): T =>
  duringVisit({ request: new Request('http://x/admin'), url: new URL('http://x/admin'), user: null, address: '' }, work);
const page = (headers: Record<string, string> = {}) =>
  new Response('<p>Hello</p>', { headers: { 'content-type': 'text/html', ...headers } });
const ruleOf = (response: Response): string => response.headers.get('content-security-policy') ?? '';

beforeEach(freshSite);

it('gives every page a key of its own, the same for all its scripts', () => {
  const [first, second] = [visit(() => [scriptKey(), scriptKey()]), visit(() => [scriptKey()])];
  expect(first[0]).toMatch(/^[\w+/]{22}==$/);
  expect(first[1]).toBe(first[0]);
  expect(second[0]).not.toBe(first[0]);
  expect(scriptKey()).toBe('');
});
it('lets only files and scripts with the key run in the panel', async () => {
  await visit(async () => {
    const rule = ruleOf(await complete(secure(page(), true), true));
    expect(rule).toContain(`; script-src 'self' 'nonce-${scriptKey()}'`);
    expect(rule).not.toContain('unsafe-inline');
    expect(panelScript('go()')).toBe(`<script nonce="${scriptKey()}">go()</script>`);
  });
});
it('leaves the site and pages with a rule of their own alone', async () => {
  await visit(async () => {
    expect(ruleOf(await complete(secure(page(), false), false))).not.toContain('nonce');
    expect(ruleOf(await complete(secure(page({ 'content-security-policy': 'sandbox' }), true), true))).toBe('sandbox');
  });
});
it('knows only plugins that come with Pressa as its own', async () => {
  await setOption('active_plugins', ['shop', 'stats']);
  expect(visit(panelPolicy)).toContain('script-src');
  expect(policyWarning()).toBe('');
});
it('says by name which plugin has switched the rule off', async () => {
  const plugin = findPlugin('stats')!;
  const author = plugin.author;
  try {
    plugin.author = 'Somebody else';
    await setOption('active_plugins', ['stats', 'forms']);
    expect(policyWarning()).toContain(plugin.name);
    expect(visit(panelPolicy)).not.toContain('script-src');
    expect(visit(panelTrial)).toContain("script-src 'self' 'nonce-");
    await noteBlocked({
      'csp-report': {
        'blocked-uri': 'inline',
        'effective-directive': 'script-src-elem',
        'document-uri': 'https://x.pl/admin/x/stats/view?a=1',
      },
    });
    expect(policyWarning()).toContain('/admin/x/stats/view');
    plugin.keepsPolicy = true;
    await setOption('active_plugins', ['stats']);
    expect([policyWarning(), visit(panelPolicy).includes('script-src')]).toEqual(['', true]);
  } finally {
    plugin.author = author;
    delete plugin.keepsPolicy;
  }
});
