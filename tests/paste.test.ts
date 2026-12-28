import { describe, expect, it } from 'vitest';
import { cleanOffice, fromWordPress } from '../src/admin/blocks/paste.ts';
import { sourceOf } from '../src/admin/blocks/paste-source.ts';

const clean = (html: string): string => cleanOffice(html).html;

describe('text from Google Docs', () => {
  const docs = (inner: string): string =>
    `<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-1a2b">${inner}</b><br class="Apple-interchange-newline">`;
  it('keeps structure and emphasis, not fonts and colours', () => {
    expect(sourceOf(docs('<p>x</p>'))).toBe('office');
    expect(
      clean(
        docs(
          '<h1 dir="ltr" style="line-height:1.38;margin-top:20pt;"><span style="font-size:20pt;font-family:Arial;font-weight:700;">Plan</span></h1><h2 dir="ltr"><span>Dalej</span></h2><p dir="ltr" style="line-height:1.38;text-align:center;"><span style="font-weight:400;">Zwykły </span><span style="font-weight:700;">gruby</span><span style="font-style:italic;"> i kursywa</span></p>',
        ),
      ),
    ).toBe('<h2>Plan</h2><h3>Dalej</h3><p class="align-center">Zwykły <strong>gruby</strong><em> i kursywa</em></p>');
  });
  it('unwraps links and does not underline them', () => {
    expect(
      clean(
        docs(
          '<p><a href="https://www.google.com/url?q=https://example.com/a?b%3D1&amp;sa=D" style="text-decoration:none;"><span style="text-decoration:underline;color:#1155cc;">link</span></a> <a href="javascript:alert(1)">zły</a></p>',
        ),
      ),
    ).toBe('<p><a href="https://example.com/a?b=1">link</a> zły</p>');
  });
  it('puts deeper lists inside of their items', () => {
    expect(
      clean(
        docs(
          '<ul><li dir="ltr" aria-level="1"><p role="presentation"><span>a</span></p></li><ul><li aria-level="2"><p><span>b</span></p></li></ul><li><p><span>c</span></p></li></ul>',
        ),
      ),
    ).toBe('<ul><li><p>a</p><ul><li><p>b</p></li></ul></li><li><p>c</p></li></ul>');
  });
  it('takes pictures out of sentences and lists them', () => {
    const { html, pictures } = cleanOffice(
      docs(
        '<p><span>przed<span style="border:none;"><img src="https://lh7-rt.googleusercontent.com/docsz/abc" width="602" height="300" alt="Kot"></span>po</span></p>',
      ),
    );
    expect(html).toBe(
      '<p>przed</p><figure class="block-image"><img src="https://lh7-rt.googleusercontent.com/docsz/abc" alt="Kot"><figcaption></figcaption></figure><p>po</p>',
    );
    expect(pictures).toEqual(['https://lh7-rt.googleusercontent.com/docsz/abc']);
  });
  it('keeps tables without their looks', () => {
    expect(
      clean(
        docs(
          '<div dir="ltr" align="left"><table style="border:none;"><colgroup><col width="100" /></colgroup><tbody><tr style="height:0"><td colspan="2" style="border:solid;"><p><span>A</span></p></td></tr><tr><td></td><td><p><span>B</span></p></td></tr></tbody></table></div>',
        ),
      ),
    ).toBe('<table><tbody><tr><td colspan="2"><p>A</p></td></tr><tr><td><p></p></td><td><p>B</p></td></tr></tbody></table>');
  });
});

describe('text from Word', () => {
  const word = (inner: string): string =>
    `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta name=Generator content="Microsoft Word 15"><style><!-- p.MsoNormal {margin:0cm;} --></style></head><body lang=PL><!--StartFragment-->${inner}<!--EndFragment--></body></html>`;
  const item = (level: number, sign: string, text: string): string =>
    `<p class=MsoListParagraphCxSpMiddle style='margin-left:36.0pt;text-indent:-18.0pt;mso-list:l0 level${level} lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>${sign}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>${text}<o:p></o:p></p>`;
  it('leaves nothing of its own behind', () => {
    const html = clean(
      word(
        `<p class=MsoTitle>Umowa<o:p></o:p></p><p class=MsoNormal><b style='mso-bidi-font-weight:normal'>Ważne</b> <span style='color:red;mso-fareast-language:PL'>tekst\r\nw dwóch liniach</span><o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p><!--[if gte vml 1]><v:shape id="x"></v:shape><![endif]-->`,
      ),
    );
    expect(html).toBe('<h2>Umowa</h2><p><strong>Ważne</strong> tekst w dwóch liniach</p>');
  });
  it('turns paragraphs with signs into lists', () => {
    expect(
      clean(
        word(
          `${item(1, '·', 'a')}${item(2, 'o', 'b')}${item(1, '·', 'c')}<p class=MsoNormal>dalej</p>${item(1, '1.', 'raz')}${item(1, '2.', 'dwa')}`,
        ),
      ),
    ).toBe(
      '<ul><li><p>a</p><ul><li><p>b</p></li></ul></li><li><p>c</p></li></ul><p>dalej</p><ol><li><p>raz</p></li><li><p>dwa</p></li></ol>',
    );
  });
  it('names pictures it was not given', () => {
    expect(cleanOffice(word('<p class=MsoNormal>x<img width=100 src="file:///C:/Users/a/clip_image001.png"></p>'))).toEqual({
      html: '<p>x</p><figure class="block-image"><img src="file:///C:/Users/a/clip_image001.png" alt=""><figcaption></figcaption></figure>',
      pictures: ['file:///C:/Users/a/clip_image001.png'],
    });
  });
  it('closes emphasis around a picture and keeps lists with pictures whole', () => {
    expect(clean(word('<p><b>przed <img src="https://x/a.png"> po</b> dalej</p>'))).toBe(
      '<p><strong>przed </strong></p><figure class="block-image"><img src="https://x/a.png" alt=""><figcaption></figcaption></figure><p><strong> po</strong> dalej</p>',
    );
    expect(clean(word(`<p>a</p>${item(1, '5.', 'x<img src="https://x/b.png">')}<p>b</p>`))).toBe(
      '<p>a</p><ol start="5"><li><p>x</p><figure class="block-image"><img src="https://x/b.png" alt=""><figcaption></figcaption></figure></li></ol><p>b</p>',
    );
    expect(clean('<ol start="3" data-x="docs-internal-guid"><li>c</li></ol>')).toBe('<ol start="3"><li><p>c</p></li></ol>');
  });
  it('lets no code through', () => {
    expect(clean(word('<p onclick="a()">x<script>alert(1)</script></p><iframe src="https://x"></iframe><p>&lt;b&gt;y</p>'))).toBe(
      '<p>x</p><p>&lt;b&gt;y</p>',
    );
  });
});
it('recognises blocks of WordPress and leaves ordinary pages to the editor', () => {
  expect(sourceOf('<!-- wp:paragraph -->\n<p>x</p>\n<!-- /wp:paragraph -->')).toBe('wordpress');
  expect(sourceOf('<p>x</p>', '<!-- wp:core/image {"id":1} -->')).toBe('wordpress');
  expect(sourceOf('<p style="color:red">x</p>')).toBeNull();
});
it('names pictures of WordPress blocks too', () => {
  const { html, pictures } = fromWordPress(
    '<!-- wp:image {"id":5} --><figure class="wp-block-image"><img src="https://old.example/a.jpg" alt="A"/><figcaption>Cap</figcaption></figure><!-- /wp:image -->',
  );
  expect(pictures).toEqual(['https://old.example/a.jpg']);
  expect(html).toContain('Cap');
});
