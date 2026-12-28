import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  becomeEntry,
  bringDocument,
  dropFolder,
  exportDocument,
  foldersOf,
  fromGoogle,
  newDocument,
  ownTemplates,
  putInFolder,
  saveFolder,
  starts,
  TEMPLATE,
} from '../src/core/documents.ts';
import { canCreate, canEdit } from '../src/core/access.ts';
import { giveAccess, levelOf, listDocs } from '../src/core/doc-access.ts';
import { readDocx } from '../src/core/docx.ts';
import { writeDocx } from '../src/core/docx-out.ts';
import { pointsOf } from '../src/core/history.ts';
import { addNote, listNotes } from '../src/core/notes.ts';
import { findPost, savePost, workingText } from '../src/core/posts.ts';
import { DOCUMENT } from '../src/core/types.ts';
import type { User } from '../src/core/users.ts';
import { makeZip, readZip } from '../src/core/zip.ts';
import { account, freshSite } from './setup.ts';

let anna: User;
let jan: User;
beforeEach(async () => {
  await freshSite();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  [anna, jan] = [await account('anna', 'editor'), await account('jan', 'author')];
});
const W =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="r" xmlns:a="a" xmlns:wp="wp" xmlns:w14="w14" xmlns:w15="w15"';
const p = (inside: string, looks = '') => `<w:p>${looks && `<w:pPr>${looks}</w:pPr>`}${inside}</w:p>`;
const r = (text: string, looks = '') => `<w:r>${looks && `<w:rPr>${looks}</w:rPr>`}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const docx = (body: string, more: [string, string | Buffer][] = []) =>
  makeZip([['word/document.xml', `<w:document ${W}><w:body>${body}</w:body></w:document>`], ...more]);

describe('zip archives', () => {
  it('come back as they went in, and damaged ones are refused', () => {
    const file = makeZip([
      ['a/ż.txt', 'treść'.repeat(500)],
      ['b.bin', Buffer.from([0, 1, 2])],
    ]);
    const read = readZip(file);
    expect([[...read.keys()], read.get('a/ż.txt')!().toString().length, [...read.get('b.bin')!()]]).toEqual([
      ['a/ż.txt', 'b.bin'],
      2500,
      [0, 1, 2],
    ]);
    expect(() => readZip(Buffer.from('to nie jest zip, tylko zwykły tekst'))).toThrow('uszkodzony');
    const bomb = Buffer.from(file);
    bomb.writeUInt32LE(5, bomb.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 24);
    expect(() => readZip(bomb).get('a/ż.txt')!()).toThrow();
  });
});

describe('documents of Word', () => {
  it('are read with headings, lists, tables, links, notes, comments and tracked changes', async () => {
    const picture = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#cc0000' } })
      .png()
      .toBuffer();
    const list = (text: string, level: number, id = 1) =>
      p(r(text), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>`);
    const file = docx(
      [
        p(r('Umowa najmu'), '<w:pStyle w:val="Tytu"/>'),
        p(r('Strony'), '<w:pStyle w:val="Nagwek1"/>'),
        p(`${r('Zwykły ')}${r('gru', '<w:b/>')}${r('by', '<w:b/>')}${r(' i ')}${r('pochyły', '<w:i/><w:b w:val="0"/>')} ${r('&lt;b&gt;')}`),
        p(`<w:hyperlink r:id="L1">${r('Adres', '<w:u w:val="single"/>')}</w:hyperlink><w:hyperlink r:id="L2">${r(' zły')}</w:hyperlink>`),
        list('Jeden', 0),
        list('Pod', 1),
        list('Dwa', 0),
        list('Pierwszy', 0, 2),
        p(
          `<w:commentRangeStart w:id="5"/>${r('Ważne zdanie')}<w:commentRangeEnd w:id="5"/><w:r><w:commentReference w:id="5"/></w:r>${r('.')}<w:r><w:footnoteReference w:id="2"/></w:r>`,
        ),
        p(
          `${r('Cena ')}<w:del w:id="1" w:author="Ewa" w:date="2026-01-02T10:00:00Z"><w:r><w:delText>100</w:delText></w:r></w:del><w:ins w:id="2" w:author="Ewa" w:date="2026-01-02T10:00:00Z">${r('200')}</w:ins>${r(' zł')}`,
        ),
        p(`<w:r><w:drawing><wp:inline><wp:docPr descr="Czerwony &quot;znak&quot;"/><a:blip r:embed="P1"/></wp:inline></w:drawing></w:r>`),
        `<w:tbl><w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>${p(r('Głowa'))}</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr>${p(r('A'))}</w:tc><w:tc>${p(r('B'))}</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr>${p('')}</w:tc><w:tc>${p(r('C'))}</w:tc></w:tr></w:tbl>`,
      ].join(''),
      [
        [
          'word/_rels/document.xml.rels',
          '<Relationships><Relationship Id="L1" Target="https://www.google.com/url?q=https://example.com/a&amp;sa=D" TargetMode="External"/><Relationship Id="L2" Target="javascript:alert(1)" TargetMode="External"/><Relationship Id="P1" Target="media/image1.png"/></Relationships>',
        ],
        ['word/media/image1.png', picture],
        [
          'word/styles.xml',
          `<w:styles ${W}><w:style w:styleId="Tytu"><w:name w:val="Title"/></w:style><w:style w:styleId="Nagwek1"><w:name w:val="heading 1"/></w:style></w:styles>`,
        ],
        [
          'word/numbering.xml',
          `<w:numbering ${W}><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num></w:numbering>`,
        ],
        [
          'word/footnotes.xml',
          `<w:footnotes ${W}><w:footnote w:type="separator" w:id="0"/><w:footnote w:id="2">${p(r('Dz.U. 2024'))}</w:footnote></w:footnotes>`,
        ],
        [
          'word/comments.xml',
          `<w:comments ${W}><w:comment w:id="5" w:author="Mecenas" w:date="2026-01-03T10:00:00Z"><w:p w14:paraId="AA">${r('Doprecyzuj')}</w:p></w:comment><w:comment w:id="6" w:author="Ewa" w:date="2026-01-04T10:00:00Z"><w:p w14:paraId="BB">${r('Zrobione')}</w:p></w:comment></w:comments>`,
        ],
        [
          'word/commentsExtended.xml',
          '<w15:commentsEx><w15:commentEx w15:paraId="AA" w15:done="0"/><w15:commentEx w15:paraId="BB" w15:paraIdParent="AA" w15:done="0"/></w15:commentsEx>',
        ],
      ],
    );
    const { post, pictures, remarks, suggestions } = await bringDocument(anna, 'umowa.docx', file);
    expect([post.title, post.type, pictures, remarks, suggestions]).toEqual(['Umowa najmu', DOCUMENT, 1, 1, 2]);
    const html = workingText(post);
    expect(html).toContain('<h2>Strony</h2><p>Zwykły <strong>gruby</strong> i <em>pochyły</em>&lt;b&gt;</p>');
    expect(html).toContain('<a href="https://example.com/a">Adres</a> zły');
    expect(html).toContain(
      '<ul><li><p>Jeden</p><ul><li><p>Pod</p></li></ul></li><li><p>Dwa</p></li></ul><ol><li><p>Pierwszy</p></li></ol>',
    );
    const [note, answer] = await listNotes(post.id);
    expect(html).toContain(`<span data-note="${note.id}">Ważne zdanie</span>.<sup class="note" title="Dz.U. 2024">*</sup>`);
    expect([note.author, note.content, note.quote, answer.content, answer.parent_id]).toEqual([
      'Mecenas',
      'Doprecyzuj',
      'Ważne zdanie',
      'Zrobione',
      note.id,
    ]);
    expect(html).toMatch(
      /Cena <del data-suggest="removed:word0001" data-by="Ewa" data-at="2026-01-02T10:00:00.000Z">100<\/del><ins data-suggest="added:word0002"[^>]*>200<\/ins> zł/,
    );
    expect(html).toMatch(/<figure class="block-image"><img src="\/uploads\/[^"]+\.png" alt="Czerwony &quot;znak&quot;" ?\/?><\/figure>/);
    expect(html).toContain(
      '<table><tbody><tr><th colspan="2"><p>Głowa</p></th></tr><tr><td rowspan="2"><p>A</p></td><td><p>B</p></td></tr><tr><td><p>C</p></td></tr></tbody></table>',
    );
    expect(html).not.toMatch(/javascript|data-remark/);
  });
  it('are written so that reading gives the same text back', async () => {
    const html =
      '<h2>Rozdział</h2><p>Tekst <strong>gruby <em>i pochyły</em></strong> &amp; <a href="https://example.com/?a=1&amp;b=2">odnośnik</a>.<sup class="note" title="Źródło &lt;1&gt;">*</sup></p><ul><li><p>Jeden</p><ul><li><p>Pod</p></li></ul></li><li><p>Dwa</p></li></ul><ol><li><p>Pierwszy</p></li></ol><blockquote><p>Cytat</p></blockquote><p><span data-note="7">Uwaga tu</span> i dalej <del data-suggest="removed:aa11" data-by="Jan" data-at="2026-01-02T10:00:00.000Z">stare</del><ins data-suggest="added:aa11" data-by="Jan" data-at="2026-01-02T10:00:00.000Z">nowe</ins></p><table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td rowspan="2"><p>1</p></td><td><p>2</p></td></tr><tr><td><p>3</p></td></tr></tbody></table>';
    const file = await writeDocx({
      title: 'Tytuł "A" <b>',
      html,
      author: 'Anna',
      picture: async () => null,
      comments: [
        { id: 7, author: 'Jan K', date: '2026-01-02T10:00:00.000Z', text: 'Dlaczego?\nNie wiem', parent: null },
        { id: 8, author: 'Anna', date: '2026-01-02T11:00:00.000Z', text: 'Bo tak', parent: 7 },
      ],
    });
    const back = readDocx(file);
    const clean = (text: string) =>
      text
        .replace(/data-suggest="(\w+):\w+"/g, 'data-suggest="$1"')
        .replace(/<\/?strong>/g, '')
        .replace(/data-(?:note|remark)="7"/g, 'data-note');
    expect(clean(back.html)).toBe(clean(html));
    expect([back.title, back.remarks]).toEqual([
      'Tytuł "A" <b>',
      [
        {
          id: '7',
          author: 'Jan K',
          date: '2026-01-02T10:00:00Z',
          text: 'Dlaczego?\nNie wiem',
          quote: 'Uwaga tu',
          done: false,
          answers: [{ author: 'Anna', date: '2026-01-02T11:00:00Z', text: 'Bo tak' }],
        },
      ],
    ]);
  });
  it('come from other files as well, and unknown ones are named', async () => {
    const bring = async (name: string, text: string) => {
      const { post } = await bringDocument(anna, name, Buffer.from(text));
      return [post.title, post.content];
    };
    expect(await bring('plan.md', '# Plan\n\n- raz\n- dwa')).toEqual([
      'Plan',
      expect.stringMatching(/<ul>\s*<li>raz<\/li>\s*<li>dwa<\/li>\s*<\/ul>/),
    ]);
    expect(await bring('notatka.txt', 'Pierwszy\nwiersz <b>\n\nDrugi')).toEqual([
      'notatka',
      '<p>Pierwszy<br />wiersz &lt;b&gt;</p><p>Drugi</p>',
    ]);
    expect(
      (await bring('s.html', '<html><head><title>x</title></head><body><p onclick="x()">Treść</p><script>1</script></body></html>'))[1],
    ).toBe('<p>Treść</p>');
    await expect(bring('a.exe', 'MZ')).rejects.toThrow('Obsługujemy');
    await expect(bring('a.doc', 'x')).rejects.toThrow('stary format');
    await expect(bringDocument(anna, 'a.docx', makeZip([['x', 'y']]))).rejects.toThrow('To nie jest dokument Worda');
    await expect(fromGoogle('https://example.com/document/d/aaaaaaaaaaaaaaaaaaaaaaaa')).rejects.toThrow('docs.google.com');
  });
  it('and PDF files leave without suggestions, with comments only in Word', async () => {
    const post = await savePost(
      {
        type: DOCUMENT,
        title: 'Zażółć: gęślą/jaźń',
        content: `<p>Treść <ins data-suggest="added:aa11" data-by="Jan" data-at="2026-01-02T10:00:00.000Z">propozycja</ins></p>${'<p>Akapit z polskimi znakami: ąćęłńóśźż.</p>'.repeat(80)}<table><tbody><tr><th>A</th><th>B</th></tr></tbody></table><ul><li>raz</li></ul>`,
        author_id: anna.id,
      },
      undefined,
      anna.id,
    );
    await addNote(post, anna, 'Sprawdzić');
    const word = await exportDocument(post, 'docx');
    expect([word.name, readDocx(word.bytes).remarks.map((item) => item.text), readDocx(word.bytes).html.includes('propozycja')]).toEqual([
      'Zażółć gęślą jaźń.docx',
      ['Sprawdzić'],
      true,
    ]);
    const pdf = await exportDocument(post, 'pdf');
    const { extractText, getDocumentProxy } = await import('unpdf');
    const { text, totalPages } = await extractText(await getDocumentProxy(new Uint8Array(pdf.bytes)), { mergePages: true });
    expect(totalPages).toBeGreaterThan(2);
    expect(text).toContain('ąćęłńóśźż');
    expect(text).toContain(`Strona 1 z ${totalPages}`);
    expect(text).not.toContain('propozycja');
  });
});

describe('working documents', () => {
  it('belong to their author until they are shared, also from an editor', async () => {
    const doc = await newDocument(jan, 'meeting');
    expect([doc.title, doc.content.startsWith('<h2>Kto był</h2><ul>'), starts().length]).toEqual(['Notatka ze spotkania', true, 4]);
    const reader = await account('nikt', 'subscriber');
    expect([
      canCreate(jan, DOCUMENT),
      canCreate(reader, DOCUMENT),
      canEdit(jan, doc),
      canEdit(anna, doc),
      await levelOf(anna, doc),
      await levelOf(await account('recenzent', 'reviewer'), doc),
    ]).toEqual([true, false, true, false, null, null]);
    expect(await levelOf(await account('szef', 'administrator'), doc)).toBe('edit');
    expect((await listDocs(anna, { shelf: 'all' })).length).toBe(0);
    await giveAccess(jan, doc, anna, 'edit');
    expect([await levelOf(anna, doc), (await listDocs(anna, { shelf: 'shared' })).map((item) => item.id)]).toEqual(['edit', [doc.id]]);
  });
  it('serve as templates and lie in private folders', async () => {
    const doc = await savePost(
      { type: DOCUMENT, title: 'Wzór pisma', content: '<p>Szanowni Państwo</p>', author_id: jan.id, meta: { [TEMPLATE]: true } },
      undefined,
      jan.id,
    );
    expect([(await ownTemplates(jan)).map((item) => item.title), await ownTemplates(anna)]).toEqual([['Wzór pisma'], []]);
    const made = await newDocument(jan, String(doc.id));
    expect([made.title, made.content, (await ownTemplates(jan)).length]).toEqual(['Wzór pisma', '<p>Szanowni Państwo</p>', 1]);
    await expect(newDocument(anna, String(doc.id))).rejects.toThrow('Nie ma takiego');
    const id = await saveFolder(jan, ' Pisma ');
    await putInFolder(jan, [doc.id, made.id], id);
    await expect(putInFolder(anna, [doc.id], id)).rejects.toThrow('folderu');
    expect([(await foldersOf(jan))[0], await foldersOf(anna), (await listDocs(jan, { shelf: 'all', folder: id })).length]).toEqual([
      { id, name: 'Pisma', count: 2 },
      [],
      2,
    ]);
    await dropFolder(anna, id);
    expect((await foldersOf(jan)).length).toBe(1);
    await dropFolder(jan, id);
    expect([(await foldersOf(jan)).length, (await listDocs(jan, { shelf: 'all' })).length]).toEqual([0, 2]);
  });
  it('become entries with their history and remarks', async () => {
    let doc = await newDocument(jan);
    doc = await savePost({ title: 'Nowy wpis', content: '<p>Treść</p>' }, doc.id, jan.id);
    await addNote(doc, jan, 'Uwaga');
    await expect(becomeEntry(jan, doc, 'page')).rejects.toThrow('uprawnień');
    await expect(becomeEntry(anna, doc, 'post')).rejects.toThrow('uprawnień');
    const entry = await becomeEntry(jan, doc, 'post');
    expect([
      entry.type,
      entry.slug,
      entry.status,
      entry.content,
      (await listNotes(entry.id)).length,
      (await pointsOf(entry)).length > 1,
    ]).toEqual(['post', 'nowy-wpis', 'draft', '<p>Treść</p>', 1, true]);
    expect((await findPost(entry.id))!.type).toBe('post');
    await expect(becomeEntry(jan, entry, 'post')).rejects.toThrow('uprawnień');
  });
});
