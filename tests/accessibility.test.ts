import { beforeEach, expect, it } from 'vitest';
import { accessReport, scanAccess } from '../src/core/access-report.ts';
import { storeFile, toVtt } from '../src/core/media.ts';
import { setOption } from '../src/core/options.ts';
import { savePost } from '../src/core/posts.ts';
import { checkAccess } from '../src/core/seo/access.ts';
import { draftStatement, statementText } from '../src/core/statement.ts';
import type { User } from '../src/core/users.ts';
import { cleanHtml } from '../src/core/util.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
});
const ids = (html: string): string[] => checkAccess(html).map((check) => check.id);

it('finds what stops people who read with a screen reader', () => {
  expect(ids('<h2>A</h2><p>Tekst i <a href="/x/">cennik mebli</a>.</p><h3>B</h3><h2>C</h2>')).toEqual(['a11y-good']);
  expect(checkAccess('<h2>A</h2><h4>Dalej</h4>')[0]).toMatchObject({ id: 'a11y-heading-skip', grade: 'bad', values: { example: 'Dalej' } });
  expect(ids('<h2> </h2>')).toContain('a11y-heading-empty');
  expect(ids('<p><strong>Nasza oferta</strong></p>')).toEqual(['a11y-heading-fake']);
  expect(ids('<p><strong>Uwaga, dziś zamknięte.</strong></p>')).toEqual(['a11y-good']);
  expect(ids('<img src="/uploads/a.jpg" alt="">')).toEqual(['a11y-alt-none']);
  expect(ids('<img src="/a.jpg" alt="IMG_2031"><img src="/b.jpg" alt="kuchnia.jpg"><img src="/c.jpg" alt="Kuchnia z oknem">')).toEqual([
    'a11y-alt-file',
  ]);
  expect(ids('<a href="/x/">Kliknij tutaj</a>')).toEqual(['a11y-link-vague']);
  expect(ids('<a href="/x/"><img src="/a.jpg" alt=""></a>')).toEqual(['a11y-alt-none', 'a11y-link-empty']);
  expect(ids('<a href="/x/"><img src="/a.jpg" alt="Cennik"></a>')).toEqual(['a11y-good']);
  expect(ids('<a href="/x/">Cennik</a> <a href="/y/">cennik</a>')).toEqual(['a11y-link-same']);
  expect(ids('<table><tr><td>a</td></tr><tr><td>b</td></tr></table>')).toEqual(['a11y-table-head']);
  expect(ids('<video src="/uploads/f.mp4" controls></video>')).toEqual(['a11y-film-captions']);
  expect(ids('<video src="/f.mp4"><track kind="captions" src="/f.vtt"></video>')).toEqual(['a11y-good']);
  expect(ids('<iframe src="https://www.youtube-nocookie.com/embed/x"></iframe>')).toEqual(['a11y-transcript']);
  expect(ids('<p>UWAGA W PIĄTEK SKLEP BĘDZIE NIECZYNNY CAŁY DZIEŃ</p>')).toEqual(['a11y-capitals']);
  expect(ids('')).toEqual([]);
});
it('counts obstacles of the whole site', async () => {
  await savePost({ status: 'publish', title: 'Dobra', content: '<p>Tekst</p>' }, undefined, boss.id);
  await savePost({ status: 'publish', title: 'Zła', content: '<img src="/uploads/a.jpg"><img src="/uploads/b.jpg">' }, undefined, boss.id);
  await savePost({ status: 'draft', title: 'Szkic', content: '<h2></h2>' }, undefined, boss.id);
  const state = {};
  expect(await scanAccess(state, Date.now() + 5000, async () => undefined)).toBe(true);
  expect(accessReport()).toMatchObject({ pages: 2, found: 1, counts: { 'a11y-alt-none': 2 }, rows: [{ title: 'Zła' }] });
});
it('takes subtitles in the older format, also of Polish films', async () => {
  const srt = '1\r\n00:00:01,000 --> 00:00:02,500\r\n<font color="red">Cześć</font>\r\n';
  expect(toVtt(Buffer.from(srt)).toString()).toBe('WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nCześć\n');
  expect(toVtt(Buffer.from(srt.replace('Cześć', 'Cze\u009c\u00e6'), 'latin1')).toString()).toContain('Cześć');
  expect(() => toVtt(Buffer.from('tekst'))).toThrow('napisami');
  const file = await storeFile('film.srt', Buffer.from(srt), boss.id);
  expect([file.mime, file.file.endsWith('.vtt')]).toEqual(['text/vtt', true]);
  expect(cleanHtml('<video src="/f.mp4" controls><track kind="captions" src="/f.vtt" onload="x()"></video>')).toMatch(
    /^<video src="\/f\.mp4" controls(="")?><track kind="captions" src="\/f\.vtt"( \/>|><\/track>)<\/video>$/,
  );
});
it('writes a statement with the identifiers the law asks for', async () => {
  await setOption('site_title', 'Szkoła <1>');
  const text = statementText('public', ['Filmy nie mają napisów.'], '2026-12-23');
  for (const id of [
    'wstep',
    'podmiot',
    'url',
    'data-publikacja',
    'data-aktualizacja',
    'status',
    'data-sporzadzenie',
    'kontakt',
    'osoba',
    'email',
    'telefon',
    'procedura',
    'architektura',
  ])
    expect(text).toContain(`id="a11y-${id}"`);
  expect(text).toContain('częściowo zgodna');
  expect(statementText('public', [])).toContain('jest zgodna');
  expect(text).toContain('Szkoła &lt;1&gt;');
  const page = await draftStatement('company', [], boss.id);
  expect([page.status, page.type]).toEqual(['draft', 'page']);
  expect(cleanHtml(text)).toContain('<span id="a11y-osoba">');
});
