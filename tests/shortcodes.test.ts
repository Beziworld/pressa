import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { network } from '../plugins/limit-login/plugin.ts';
import { publicAddress } from '../src/core/outside.ts';
import { addShortcode, doShortcodes, removeShortcodes } from '../src/core/shortcodes.ts';
import { cleanHtml } from '../src/core/util.ts';

beforeEach(() => {
  addShortcode('empty', () => '', 'test');
  addShortcode('value', () => 'javascript:alert(1)', 'test');
  addShortcode('box', ({ kind = 'a' }, content) => `<div class="${kind}">${content}</div>`, 'test');
});
afterEach(() => removeShortcodes('test'));

describe('shortcodes', () => {
  it('work in text, around tags and inside each other', async () => {
    expect(await doShortcodes('<p>[box kind="b"]</p><p>x [value]</p><p>[/box]</p>')).toContain(
      '<div class="b"></p><p>x javascript:alert(1)</p><p></div>',
    );
    expect(await doShortcodes('<p>[[value]] [other]</p>')).toBe('<p>[value] [other]</p>');
    expect(await doShortcodes('[box kind=&quot;c&quot;]y[/box]')).toBe('<div class="c">y</div>');
  });
  it('never touch attributes, so cleaned content stays clean', async () => {
    for (const attack of [
      '<img src="/x" alt="[empty id=zz]">a[/empty]" onerror="alert(1)" y=<b>z</b>',
      `<img src="/x" alt='[empty id=zz]'>a[/empty]' onerror='alert(1)' y=<b>z</b>`,
      '<a href="[value]">x</a>',
      '<p>[empty <a title="]">x</a></p>',
      '<p>[empty]</p><a title="[/empty]" href="/y">x</a>',
    ]) {
      const clean = cleanHtml(attack);
      expect(await doShortcodes(clean)).not.toMatch(/<[^>]*(onerror|javascript:)/);
      expect((await doShortcodes(clean)).match(/<[a-z][^>]*>/g)).toEqual(clean.match(/<[a-z][^>]*>/g));
    }
  });
});

describe('addresses', () => {
  it('counts one IPv6 network as one address', () => {
    expect(network('192.0.2.7')).toBe('192.0.2.7');
    expect(network('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(network('2001:db8:1:2::ffff')).toBe('2001:db8:1:2::/64');
    expect(network('::1')).toBe('0:0:0:0::/64');
  });
  it('refuses private targets of the import', async () => {
    for (const address of [
      'http://127.0.0.1/a',
      'http://[::1]/a',
      'http://10.1.2.3/',
      'http://169.254.169.254/',
      'http://192.0.2.1:8080/',
      'ftp://192.0.2.1/',
    ])
      expect(await publicAddress(new URL(address)), address).toBeNull();
    expect(await publicAddress(new URL('https://93.184.216.34/a.png'))).toEqual({ address: '93.184.216.34', family: 4 });
  });
});
