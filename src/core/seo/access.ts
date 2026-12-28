import type { Check, Grade } from './analysis.ts';

/**
 * Looks for things in a text that stop people who use a screen reader, a keyboard or see less
 * clearly. It runs in the editor on every change and on the server over the whole site.
 */
const decode = (text: string): string =>
  text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
const strip = (html: string): string =>
  decode(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
const attribute = (tag: string, name: string): string | null => {
  const found = new RegExp(`\\s${name}(?:="([^"]*)")?(?=[\\s/>])`).exec(tag);
  return found ? decode(found[1] ?? '') : null;
};
/** Words of a link that say nothing about where it leads. */
const VAGUE =
  /^(?:kliknij(?: tutaj| tu)?|tutaj|tu|wi[eę]cej|czytaj(?: wi[eę]cej| dalej)?|zobacz(?: wi[eę]cej)?|link|dalej|szczeg[oó][lł]y|click(?: here)?|here|(?:read )?more|learn more|details|hier(?: klicken)?|(?:mehr|weiter)(?: lesen| erfahren)?|details)[\s.…>»→]*$/i;
const FILE =
  /^[\w()\s-]+\.(?:jpe?g|png|gif|webp|avif|svg|heic)$|^(?:img|dsc|dscn|image|photo|zdj[eę]cie|screenshot|zrzut ekranu|pxl|whatsapp image)[\s_\d.()-]*$/i;

export function checkAccess(source: string): Check[] {
  const html = source.replace(/<(pre|script|style)\b[\s\S]*?<\/\1>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const checks: Check[] = [];
  const bad = (id: string, list: string[], grade: Grade = 'bad'): void => {
    if (list.length)
      checks.push({ id, grade, values: { count: list.length, example: list[0].length > 60 ? `${list[0].slice(0, 57)}…` : list[0] } });
  };

  const headings = [...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map(([, level, body]) => ({
    level: Number(level),
    text: strip(body),
    picture: /<img\b[^>]*\salt="[^"]+"/.test(body),
  }));
  const skips: { text: string; level: number; before: number }[] = [];
  // The title of the page is the first heading, so the text begins with the second level.
  let before = 1;
  for (const heading of headings) {
    if (heading.level > before + 1) skips.push({ ...heading, before });
    before = heading.level;
  }
  bad(
    'a11y-heading-skip',
    skips.map((item) => item.text || `H${item.level}`),
  );
  if (skips.length) Object.assign(checks.at(-1)!.values!, { level: skips[0].level, wanted: skips[0].before + 1 });
  bad(
    'a11y-heading-empty',
    headings.filter((heading) => !heading.text && !heading.picture).map((heading) => `H${heading.level}`),
  );
  // A whole short paragraph in bold is a heading for the eye only.
  bad(
    'a11y-heading-fake',
    [...html.matchAll(/<p\b[^>]*>\s*<(strong|b)>([\s\S]*?)<\/\1>\s*<\/p>/g)]
      .map(([, , body]) => strip(body))
      .filter((text) => text.length > 2 && text.length < 80 && !/[.!?…:;,]$/.test(text)),
    'ok',
  );

  const pictures = [...html.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>|<img\b[^>]*>/g)].map(([tag]) => tag);
  const images = [...html.matchAll(/<img\b[^>]*>/g)].map(([tag]) => ({
    alt: attribute(tag, 'alt'),
    name: (attribute(tag, 'src') ?? '').split(/[?#]/)[0].split('/').at(-1) ?? '',
  }));
  bad(
    'a11y-alt-none',
    images.filter((image) => !image.alt?.trim()).map((image) => image.name),
    'ok',
  );
  bad(
    'a11y-alt-file',
    images.filter((image) => image.alt && FILE.test(image.alt.trim())).map((image) => image.alt!),
  );
  bad(
    'a11y-alt-long',
    images.filter((image) => (image.alt ?? '').length > 250).map((image) => image.alt!),
    'ok',
  );

  const links = pictures
    .filter((tag) => /^<a\b/.test(tag) && /\shref=/.test(tag.slice(0, tag.indexOf('>') + 1)))
    .map((tag) => {
      const open = tag.slice(0, tag.indexOf('>') + 1);
      return {
        href: attribute(open, 'href') ?? '',
        text:
          attribute(open, 'aria-label') ||
          strip(tag) ||
          [...tag.matchAll(/<img\b[^>]*>/g)]
            .map(([image]) => attribute(image, 'alt') ?? '')
            .join(' ')
            .trim(),
      };
    });
  bad(
    'a11y-link-empty',
    links.filter((link) => !link.text).map((link) => link.href),
  );
  bad(
    'a11y-link-vague',
    links.filter((link) => VAGUE.test(link.text)).map((link) => link.text),
  );
  bad(
    'a11y-link-address',
    links.filter((link) => /^https?:\/\/\S{25,}$/.test(link.text)).map((link) => link.text),
    'ok',
  );
  const places = new Map<string, Set<string>>();
  for (const link of links)
    if (link.text && !VAGUE.test(link.text)) {
      const key = link.text.toLocaleLowerCase();
      places.set(key, (places.get(key) ?? new Set()).add(link.href.replace(/\/$/, '')));
    }
  bad(
    'a11y-link-same',
    [...places].filter(([, targets]) => targets.size > 1).map(([text]) => text),
    'ok',
  );

  bad(
    'a11y-table-head',
    [...html.matchAll(/<table\b[\s\S]*?<\/table>/g)]
      .filter(([table]) => !/<th\b/.test(table) && (table.match(/<tr\b/g) ?? []).length > 1)
      .map(([table]) => strip(table)),
  );
  bad(
    'a11y-film-captions',
    [...html.matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video>/g)]
      .filter(([, , body]) => !/<track\b/.test(body))
      .map(([, open]) => (attribute(` ${open} `, 'src') ?? '').split('/').at(-1) ?? ''),
  );
  const spoken = html.match(/<audio\b|<iframe\b[^>]*(?:youtube|vimeo)/g)?.length ?? 0;
  if (spoken && !/class="[^"]*\btranscript\b/.test(html)) checks.push({ id: 'a11y-transcript', grade: 'ok', values: { count: spoken } });
  bad(
    'a11y-capitals',
    [...html.matchAll(/<(p|li|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/g)]
      .map(([, , body]) => strip(body))
      .filter((text) => text.length > 30 && text === text.toLocaleUpperCase() && /\p{L}{4}/u.test(text)),
    'ok',
  );
  if (!checks.length && html.trim()) checks.push({ id: 'a11y-good', grade: 'good' });
  return checks;
}
