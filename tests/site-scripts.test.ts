import { beforeEach, expect, it } from 'vitest';
import { setOption } from '../src/core/options.ts';
import { findPlugin } from '../src/core/plugins.ts';
import { noteBlocked, scriptPolicy, trialPolicy, wantedScripts } from '../src/core/scripts.ts';
import { admitScript, hashOf, siteScript, trustScripts } from '../src/core/site-scripts.ts';
import { duringVisit } from '../src/core/visit.ts';
import { secure } from '../src/steps/finish.ts';
import { freshSite } from './setup.ts';

const visit = <T>(work: () => T): T =>
  duringVisit({ request: new Request('http://x/'), url: new URL('http://x/'), user: null, address: '' }, work);
const headerOf = (response: Response, trial = false): string =>
  response.headers.get(`content-security-policy${trial ? '-report-only' : ''}`) ?? '';
beforeEach(freshSite);

it('lets only scripts printed by the site run in a page, each page with its own', async () => {
  await setOption('scripts_guard', true);
  await setOption('scripts_own', true);
  const rule = visit(() => {
    expect(siteScript('one()')).toBe('<script>one()</script>');
    trustScripts('<script async>two()</script><script src="/a.js"></script><script type="application/ld+json">{"a":1}</script>');
    return headerOf(secure(new Response(''), false));
  });
  expect(rule).toContain(hashOf('one()'));
  expect(rule).toContain(hashOf('two()'));
  expect(rule).not.toContain(hashOf('{"a":1}'));
  expect(rule).not.toContain('unsafe-inline');
  expect(visit(scriptPolicy)).not.toContain(hashOf('one()'));
});
it('tries the rule without stopping anything and lists what it would stop', async () => {
  expect(visit(() => headerOf(secure(new Response(''), false), true))).toBe('');
  await setOption('scripts_watch', true);
  const page = visit(() => {
    siteScript('one()');
    return secure(new Response(''), false);
  });
  expect(headerOf(page)).not.toContain('script-src');
  expect(headerOf(page, true)).toContain(hashOf('one()'));
  const report = { 'effective-directive': 'script-src-elem', 'document-uri': 'https://x.pl/a/', 'script-sample': 'steal( )' };
  for (let turn = 0; turn < 2; turn++) await noteBlocked({ 'csp-report': { ...report, 'blocked-uri': 'inline' } });
  expect(wantedScripts()).toMatchObject([{ kind: 'inline', about: 'steal( )', page: '/a/' }]);
  await setOption('scripts_guard', true);
  await setOption('scripts_own', true);
  expect(visit(trialPolicy)).toBe('');
});
it('knows servers of running plugins without asking', async () => {
  const plugin = findPlugin('stats')!;
  plugin.scripts = (settings) => [`https://${settings.nothing ?? 'cdn'}.example.com/a.js`, 'http://plain.example.com', 'x'];
  try {
    await setOption('scripts_guard', true);
    expect(scriptPolicy()).not.toContain('example.com');
    await setOption('active_plugins', ['stats']);
    expect(scriptPolicy()).toContain('https://cdn.example.com');
    expect(scriptPolicy()).not.toContain('plain.example.com');
    await noteBlocked({ 'csp-report': { 'effective-directive': 'script-src-elem', 'blocked-uri': 'https://cdn.example.com/b.js' } });
    expect(wantedScripts()).toEqual([]);
  } finally {
    delete plugin.scripts;
  }
});
it('adds a script to a page that has its rule already', () => {
  const made = admitScript(
    [
      ['content-security-policy', "script-src 'self' 'sha256-abc='; report-uri /x"],
      ['etag', 'a'],
    ],
    'late()',
  );
  expect(made[0][1]).toBe(`script-src ${hashOf('late()')} 'self' 'sha256-abc='; report-uri /x`);
  expect(admitScript([['content-security-policy', "script-src 'self' 'unsafe-inline'"]], 'late()')[0][1]).not.toContain('sha256');
});
