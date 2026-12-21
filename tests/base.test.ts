import { describe, expect, it } from 'vitest';
import { rebaseHtml, requestBase, withBase } from '../src/core/base.ts';

describe('site in a subfolder', () => {
  it('accepts only a clean folder from the header', () => {
    const request = (value: string) => new Request('http://x/', { headers: { 'x-pressa-base': value } });
    expect(requestBase(request('/blog'))).toBe('/blog');
    expect(requestBase(request('/a/b-c'))).toBe('/a/b-c');
    expect(requestBase(request('blog'))).toBe('');
    expect(requestBase(request('/blog/'))).toBe('');
    expect(requestBase(request('/"><script>'))).toBe('');
  });
  it('adds the folder once and leaves other addresses alone', () => {
    expect(withBase('/blog', '/admin?x=1')).toBe('/blog/admin?x=1');
    expect(withBase('/blog', '/blog/admin')).toBe('/blog/admin');
    expect(withBase('/blog', '/blog')).toBe('/blog');
    expect(withBase('/blog', '/blogger')).toBe('/blog/blogger');
    expect(withBase('/blog', '//cdn.example.com/a.js')).toBe('//cdn.example.com/a.js');
    expect(withBase('/blog', 'https://example.com/')).toBe('https://example.com/');
    expect(withBase('', '/admin')).toBe('/admin');
  });
  it('moves links, sources, forms and styles of a page', () => {
    const page = `<html lang="pl"><link href="/_astro/a.css"><a href='/o-nas'>x</a><img src="/uploads/a.jpg" srcset="/uploads/a.jpg 1x, /uploads/b.jpg 2x"><form action="/admin/login"><div style="background:url(/uploads/c.jpg)"></div><a href="https://example.com/x">y</a><textarea>&lt;img src=&quot;/uploads/a.jpg&quot;&gt;</textarea></html>`;
    const moved = rebaseHtml(page, '/blog');
    expect(moved).toContain('<html data-base="/blog" lang="pl">');
    expect(moved).toContain('href="/blog/_astro/a.css"');
    expect(moved).toContain("href='/blog/o-nas'");
    expect(moved).toContain('srcset="/blog/uploads/a.jpg 1x, /blog/uploads/b.jpg 2x"');
    expect(moved).toContain('action="/blog/admin/login"');
    expect(moved).toContain('url(/blog/uploads/c.jpg)');
    expect(moved).toContain('href="https://example.com/x"');
    expect(moved).toContain('src=&quot;/uploads/a.jpg&quot;');
    expect(rebaseHtml(moved, '/blog')).toBe(moved);
    expect(rebaseHtml(page, '')).toBe(page);
  });
});
