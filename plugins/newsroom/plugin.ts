import { csvLine } from '@/core/csv';
import { all } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { isLanguage, language, archivePath, localPath, mainLanguage, own, t, withLanguage } from '@/core/i18n';
import { findMedia, mediaUrl } from '@/core/media';
import { option, setOption } from '@/core/options';
import type { Plugin, RequestContext } from '@/core/plugins';
import { authorsOf } from '@/core/authors';
import { findPost, formatDate, mainTerm, meta, permalink, postTerms, termLink, type Post } from '@/core/posts';
import { contentHtml, siteUrl } from '@/core/render';
import { contentTypes, taxonomies } from '@/core/types';
import { can } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { isOwnPage } from '../shared/entry';
import { iso, local, moment } from '../booking/time';
import { addScreens } from './admin';
import { BAR, barHtml, barNow, draftsOf, frontAt, frontHtml, frontsOf, partsOf, SERIES } from './front';
import { changesSince, liveHtml, noteHtml, notesOf } from './live';
import { billsFor, closedMonth } from './pay';
import css from './newsroom.css?raw';
import { issuePdf } from './print';

const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values));
interface Correction {
  day: string;
  text: string;
}
const correctionsOf = (fields: Record<string, any>): Correction[] =>
  (Array.isArray(fields.nr_corrections) ? fields.nr_corrections : []).filter((row: Correction) => row?.text && row?.day);
/** Until when nobody outside of the office may read a text. The field holds local time, and this is universal. */
export const embargoOf = (fields: Record<string, any>): string => {
  const [day, time] = [String(fields.nr_embargo_day ?? ''), String(fields.nr_embargo_time ?? '') || '00:00'];
  return /^\d{4}-\d\d-\d\d$/.test(day) && /^\d\d:\d\d/.test(time) ? iso(moment(`${day}T${time.slice(0, 5)}`, option('timezone'))) : '';
};

export default {
  slug: 'newsroom',
  name: 'Redakcja',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description:
    'Dla gazet i portali: strona główna układana ręcznie, pilne wiadomości, relacje na żywo, serie, embargo, sprostowania, wierszówki i wydanie do druku.',
  needs: { schedule: true },
  options: ['nr_fronts', 'nr_drafts', 'nr_bar', 'nr_rates'],
  settings: [
    {
      title: 'Teksty',
      fields: [
        {
          name: 'old_years',
          label: 'Ostrzegaj przy tekstach starszych niż (lata)',
          type: 'number',
          default: 2,
          min: 0,
          max: 50,
          help: '0: nie ostrzegaj.',
        },
        {
          name: 'corrections',
          label: 'Jak zgłosić błąd',
          type: 'text',
          placeholder: 'redakcja@example.com',
          help: 'E-mail pod sprostowaniami. Pusty: nic nie pokażemy.',
        },
      ],
    },
  ],
  register(api) {
    const news = (): string[] =>
      contentTypes()
        .filter((type) => type.name !== 'page' && type.supports.includes('editor'))
        .map((type) => type.name);
    api.addCapability({
      name: 'newsroom',
      label: 'Redakcja',
      help: 'Strona główna, pilne wiadomości, relacje na żywo i wydania do druku.',
    });
    api.addCapability({ name: 'newsroom_pay', label: 'Wierszówki', help: 'Stawki autorów i rozliczenie miesiąca.' });
    api.addTaxonomy({
      name: SERIES,
      label: t('Serie i dossier'),
      singular: t('Seria'),
      slug: 'seria',
      hierarchical: false,
      types: 'texts',
    });
    api.addPostFields(
      'Redakcja',
      [
        { name: 'nr_kicker', label: 'Nadtytuł', type: 'text', placeholder: 'Reportaż' },
        {
          name: 'nr_part',
          label: 'Numer w serii',
          type: 'number',
          min: 0,
          max: 9999,
          help: 'Serię wybierz w polu „Serie i dossier”. Bez numerów o kolejności decyduje data.',
        },
        { name: 'nr_live', label: 'Relacja na żywo', type: 'toggle', help: 'Kolejne minuty dodasz na ekranie „Relacje na żywo”.' },
        { name: 'nr_live_over', label: 'Relacja zakończona', type: 'toggle', when: { field: 'nr_live', is: ['1'] } },
        {
          name: 'nr_embargo_day',
          label: 'Embargo do dnia',
          type: 'date',
          inner: true,
          help: 'Wcześniejsza publikacja sama się przesunie na tę chwilę.',
        },
        { name: 'nr_embargo_time', label: 'Embargo do godziny', type: 'time', inner: true },
        {
          name: 'nr_corrections',
          label: 'Sprostowania',
          type: 'repeater',
          button: 'Dodaj sprostowanie',
          max: 50,
          fields: [
            { name: 'day', label: 'Data', type: 'date', required: true },
            { name: 'text', label: 'Co było źle i jak jest naprawdę', type: 'textarea', required: true },
          ],
        },
        { name: 'nr_fee', label: 'Wierszówka za ten tekst (zł)', type: 'text', inner: true, help: 'Pusta: według stawki autora.' },
      ],
      { types: news() },
    );
    api.addFilter('head', (html) => `${html}<style>${css}</style>`);
    api.addFilter('body.start', (html) => {
      const bar = barNow();
      return bar ? `${barHtml(bar)}${html}` : html;
    });

    /* Embargo */
    api.addFilter('post.data', async (data, previous) => {
      const status = data.status ?? previous?.status;
      if (status !== 'publish' && status !== 'future') return data;
      const before = previous ? await meta(previous.id) : {};
      const until = embargoOf({ ...before, ...(data.meta ?? {}) });
      const planned = data.published_at ?? previous?.published_at ?? new Date().toISOString();
      // A text already read by everybody is not taken back by a date written into it afterwards.
      return until && until > new Date().toISOString() && planned < until && previous?.status !== 'publish'
        ? { ...data, published_at: until }
        : data;
    });

    /* What stands around a text */
    api.addFilter('title', async (html, post) => {
      const kicker = String((await meta(post.id)).nr_kicker ?? '').trim();
      return kicker ? `<span class="nr-kicker">${escapeHtml(kicker)}</span> ${html}` : html;
    });
    api.addFilter(
      'content',
      async (html, post) => {
        if (!post || !news().includes(post.type) || post.password) return html;
        const fields = await meta(post.id);
        const until = embargoOf(fields);
        const embargo =
          post.status !== 'publish' && until > new Date().toISOString()
            ? `<p class="nr-notice is-loud"><strong>${say('Embargo do: {date}', { date: formatDate(until, { dateStyle: 'long', timeStyle: 'short' }) })}</strong><br>${say('Do tej chwili nie publikuj ani nie cytuj tego tekstu.')}</p>`
            : '';
        if (post.status !== 'publish' || !(await isOwnPage(post))) return `${embargo}${html}`;
        const years = Number(api.settings().old_years ?? 2);
        const age = Math.floor((Date.now() - Date.parse(post.published_at ?? post.created_at)) / (365.25 * 864e5));
        const old =
          years && age >= years
            ? `<p class="nr-notice">${say('Ten tekst ma ponad {count} lat. Część informacji mogła się zmienić.', { count: age })}</p>`
            : '';
        const corrections = correctionsOf(fields);
        const mended = corrections.length
          ? `<aside class="nr-corrections" id="corrections"><h2>${say('Sprostowania')}</h2><ul>${[...corrections]
              .sort((a, b) => b.day.localeCompare(a.day))
              .map(
                (row) =>
                  `<li><time datetime="${escapeHtml(row.day)}">${escapeHtml(formatDate(`${row.day}T12:00:00.000Z`, { dateStyle: 'long' }))}</time><br>${escapeHtml(row.text).replace(/\n/g, '<br>')}</li>`,
              )
              .join(
                '',
              )}</ul>${api.settings().corrections ? `<p>${say('Widzisz błąd? Napisz:')} <a href="mailto:${escapeHtml(api.settings().corrections)}">${escapeHtml(api.settings().corrections)}</a></p>` : ''}</aside>`
          : '';
        // Whoever has read the text before looks at the beginning, so the note about a mistake stands there too.
        const hint = corrections.length
          ? `<p class="nr-notice"><a href="#corrections">${say('Ten tekst poprawiliśmy. Zobacz sprostowania.')}</a></p>`
          : '';
        const live = fields.nr_live ? await liveHtml(post, !fields.nr_live_over) : '';
        const series = (
          await Promise.all(
            (await postTerms(post.id, SERIES)).map(async (term) => {
              const parts = await partsOf(term.id);
              const at = parts.findIndex((item) => item.id === post.id);
              if (parts.length < 2 || at < 0) return '';
              const step = async (item: Post | undefined, label: string): Promise<string> =>
                item
                  ? `<a href="${escapeHtml(await permalink(item))}"><small>${say(label)}</small>${escapeHtml(item.title)}</a>`
                  : '<span></span>';
              return `<nav class="nr-series" aria-label="${say('Seria')}: ${escapeHtml(term.name)}"><p><a href="${escapeHtml(termLink(term))}"><strong>${escapeHtml(term.name)}</strong></a> ${say('część {number} z {count}', { number: at + 1, count: parts.length })}</p><div>${await step(parts[at - 1], 'Poprzednia część')}${await step(parts[at + 1], 'Następna część')}</div></nav>`;
            }),
          )
        ).join('');
        return `${old}${hint}${html}${live}${mended}${series}`;
      },
      40,
    );
    // Search engines read corrections as well.
    api.addFilter('head', async (html, { query }) => {
      const post = query.kind === 'single' ? query.post : undefined;
      const corrections = post && !post.password ? correctionsOf(await meta(post.id)) : [];
      return corrections.length
        ? `${html}<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'NewsArticle', '@id': `${siteUrl(await permalink(post!))}#article`, headline: post!.title, correction: corrections.map((row) => ({ '@type': 'CorrectionComment', text: row.text, datePublished: row.day })) }).replace(/</g, '\\u003c')}</script>`
        : html;
    });

    /* Blocks */
    api.addBlock({
      name: 'newsroom-front',
      label: 'Strona główna redakcji',
      icon: 'layout',
      category: 'dynamic',
      description: 'Układ tekstów z ekranu „Strona główna redakcji”.',
      keywords: 'portal gazeta czołówka',
      fields: [],
      render: () => {
        const visit = currentVisit();
        const asked = visit?.url.searchParams.get('nr_at') ?? '';
        const at =
          /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(asked) && can(visit?.user, 'newsroom')
            ? iso(moment(asked, option('timezone')))
            : new Date().toISOString();
        const wanted = visit?.url.searchParams.get('nr_draft') ?? '';
        const draft = wanted && can(visit?.user, 'newsroom') ? draftsOf().find((item) => item.id === wanted) : undefined;
        return frontHtml(draft ?? frontAt(at), at);
      },
    });
    api.addBlock({
      name: 'newsroom-archive',
      label: 'Archiwum lat i miesięcy',
      icon: 'clock',
      category: 'dynamic',
      description: 'Wszystkie lata z liczbą tekstów w każdym miesiącu.',
      keywords: 'historia stare numery',
      fields: [],
      render: async () => {
        const rows = await all(
          "SELECT SUBSTR(published_at, 1, 7) AS month, COUNT(*) AS posts FROM {posts} WHERE type = 'post' AND status = 'publish' AND language IN (?, '') GROUP BY SUBSTR(published_at, 1, 7) ORDER BY month DESC",
          language(),
        );
        const years = [...new Set(rows.map((row) => String(row.month).slice(0, 4)))];
        return years.length
          ? `<div class="nr-archive">${years
              .map(
                (year, index) =>
                  `<details${index ? '' : ' open'}><summary>${year} <small>(${rows.filter((row) => row.month.startsWith(year)).reduce((sum, row) => sum + Number(row.posts), 0)})</small></summary><ul>${rows
                    .filter((row) => row.month.startsWith(year))
                    .map(
                      (row) =>
                        `<li><a href="${escapeHtml(archivePath(row.month.replace('-', '/')))}">${escapeHtml(new Intl.DateTimeFormat(language(), { month: 'long' }).format(new Date(`${row.month}-15T12:00:00Z`)))}</a> <small>${row.posts}</small></li>`,
                    )
                    .join('')}</ul></details>`,
              )
              .join('')}</div>`
          : '';
      },
    });
    api.addBlock({
      name: 'newsroom-series',
      label: 'Seria',
      icon: 'list',
      category: 'dynamic',
      description: 'Wszystkie części serii po kolei.',
      keywords: 'dossier cykl',
      fields: [{ name: 'term', label: 'Seria', type: 'term', taxonomy: SERIES }],
      render: async ({ term }) => {
        const parts = await partsOf(Number(term) || 0);
        return parts.length
          ? `<ol class="nr-parts">${(await Promise.all(parts.map(async (post) => `<li><a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a></li>`))).join('')}</ol>`
          : '';
      },
    });

    /* Addresses */
    api.addRoute('live', async ({ request, url, user }) => {
      const post = await findPost(Number(url.searchParams.get('post')) || 0);
      if (!post || (post.status !== 'publish' && !can(user, 'newsroom')) || post.password || post.closed || !(await meta(post.id)).nr_live)
        return errorResponse(404, { request });
      const [since, before] = [url.searchParams.get('since') ?? '', url.searchParams.get('before') ?? ''];
      const code = url.searchParams.get('language') ?? '';
      return withLanguage(isLanguage(code) ? code : mainLanguage(), true, async () => {
        const stamp = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/;
        if (stamp.test(before)) {
          const address = await permalink(post);
          return Response.json(
            {
              notes: await Promise.all(
                (await notesOf(post.id, before)).map(async (note) => ({ id: note.id, html: await noteHtml(note, address) })),
              ),
            },
            { headers: { 'cache-control': 'public, max-age=30' } },
          );
        }
        return Response.json(
          { ...(await changesSince(post, stamp.test(since) ? since : new Date(0).toISOString())), more: t('Nowe wpisy: {count}. Pokaż') },
          { headers: { 'cache-control': 'public, max-age=5' } },
        );
      });
    });
    const cdata = (value: string): string => `<![CDATA[${value.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
    /** Feed for aggregators: whole texts with pictures and their authors, for everything or for one section. */
    api.addRoute('feed', async ({ request, url }: RequestContext) => {
      const slug = url.searchParams.get('category') ?? '';
      // Categories, tags and series have addresses of their own, so the same word may stand in each of them; a section is a category first.
      const known = taxonomies()
        .filter((item) => contentTypes().some((type) => news().includes(type.name) && type.taxonomies.includes(item.name)))
        .sort((a, b) => Number(b.name === 'category') - Number(a.name === 'category') || Number(b.hierarchical) - Number(a.hierarchical))
        .map((item) => item.name);
      const found = slug
        ? await all<{ id: number; name: string; taxonomy: string }>(
            `SELECT id, name, taxonomy FROM {terms} WHERE slug = ? AND language IN (?, '') AND taxonomy IN (${known.map(() => '?').join(', ')})`,
            slug,
            mainLanguage(),
            ...known,
          )
        : [];
      const term = found.sort((a, b) => known.indexOf(a.taxonomy) - known.indexOf(b.taxonomy))[0] ?? null;
      if (slug && !term) return errorResponse(404, { request });
      const names = news();
      const posts = await all<Post>(
        `SELECT * FROM {posts} WHERE type IN (${names.map(() => '?').join(', ')}) AND status = 'publish' AND password IS NULL AND closed = '' AND id NOT IN (SELECT post_id FROM {post_meta} WHERE name = 'seo_noindex' AND value = 'true') AND language IN (?, '') ${term ? 'AND id IN (SELECT post_id FROM {term_links} WHERE term_id = ?)' : ''} ORDER BY published_at DESC LIMIT 50`,
        ...names,
        mainLanguage(),
        ...(term ? [term.id] : []),
      );
      const items = await Promise.all(
        posts.map(async (post) => {
          const link = escapeHtml(siteUrl(await permalink(post)));
          const image = await findMedia(post.featured_id);
          const section = await mainTerm(post);
          // Programs between the site and readers keep this answer, so it is made as for a guest.
          const whole = (await contentHtml(post, null))
            .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
            .replace(/(\s(?:src|href)=")(\/(?!\/))/g, (_, start: string, slash: string) => `${start}${siteUrl('')}${slash}`);
          return `<item><title>${escapeHtml(post.title)}</title><link>${link}</link><guid isPermaLink="true">${link}</guid><pubDate>${new Date(post.published_at!).toUTCString()}</pubDate><atom:updated>${post.updated_at}</atom:updated>${(await authorsOf(post)).map((author) => `<dc:creator>${cdata(author.name)}</dc:creator>`).join('')}${section ? `<category>${escapeHtml(section.name)}</category>` : ''}<description>${cdata(escapeHtml(post.excerpt))}</description><content:encoded>${cdata(whole)}</content:encoded>${image ? `<media:content url="${escapeHtml(siteUrl(mediaUrl(image, 'large')))}" medium="image">${image.caption ? `<media:description>${escapeHtml(image.caption)}</media:description>` : ''}${image.credit ? `<media:credit>${escapeHtml(image.credit)}</media:credit>` : ''}</media:content>` : ''}</item>`;
        }),
      );
      return new Response(
        `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>${escapeHtml([own(option('site_title')), term?.name].filter(Boolean).join(': '))}</title><link>${escapeHtml(siteUrl(localPath('/')))}</link><description>${escapeHtml(own(option('tagline')))}</description><language>${escapeHtml(mainLanguage())}</language><atom:link href="${escapeHtml(siteUrl(`/pressa/newsroom/feed${slug ? `?category=${encodeURIComponent(slug)}` : ''}`))}" rel="self" type="application/rss+xml"/>${items.join('')}</channel></rss>`,
        { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'public, max-age=300' } },
      );
    });
    api.addRoute('pay', async ({ request, url, user }) => {
      const month = url.searchParams.get('month') ?? '';
      if (!can(user, 'newsroom_pay') || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return errorResponse(404, { request });
      const lines = ((await closedMonth(api, month))?.bills ?? (await billsFor(month))).flatMap((bill) =>
        bill.lines.map((line) =>
          csvLine([
            bill.name,
            line.post.title,
            local(line.post.published_at!, option('timezone')).slice(0, 10),
            String(line.signs),
            (line.fee / 100).toFixed(2).replace('.', ','),
          ]),
        ),
      );
      return new Response(`\uFEFF${csvLine([t('Autor'), t('Tekst'), t('Data'), t('Znaki'), t('Kwota')])}${lines.join('')}`, {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="wierszowki-${month}.csv"`,
          'cache-control': 'private, no-store',
        },
      });
    });
    api.addRoute('issue', async ({ request, url, user }) => {
      if (!can(user, 'newsroom')) return errorResponse(404, { request });
      const read = (name: string, most: number): string => (url.searchParams.get(name) ?? '').trim().slice(0, most);
      const found = (
        await Promise.all(
          url.searchParams
            .getAll('ids[]')
            .concat(url.searchParams.getAll('post'))
            .slice(0, 100)
            .map((id) => findPost(Number(id) || 0)),
        )
      ).filter((post): post is Post => post?.status === 'publish' && !post.password);
      if (!found.length) return errorResponse(422, { request, title: t('Zaznacz co najmniej jeden tekst.') });
      const place = (post: Post): number => Number(read(`place_${post.id}`, 5)) || 999;
      const body = await withLanguage(mainLanguage(), true, () =>
        issuePdf(
          [...found].sort((a, b) => place(a) - place(b)),
          { title: read('title', 100) || option('site_title'), about: read('about', 200), columns: Number(read('columns', 1)) || 2 },
        ),
      );
      return new Response(new Uint8Array(body), {
        headers: {
          'content-type': 'application/pdf',
          'content-disposition': 'inline; filename="wydanie.pdf"',
          'cache-control': 'private, no-store',
        },
      });
    });

    /** Pages wait ready for visitors, so an arrangement that begins now and a message whose time is over have to renew them. */
    api
      .schedule('front', 'Zmiana układu strony głównej i pilnej wiadomości', async () => {
        let changed = 0;
        const seen = String((await api.records.list<{ id: string }>('front', { perPage: 1 }))[0]?.data.id ?? '');
        const current = frontAt(new Date().toISOString())?.id ?? '';
        if (current !== seen) {
          await api.records.add('front', { id: current });
          await api.records.prune('front', new Date(Date.now() - 1000).toISOString());
          if (seen) {
            await setOption('nr_fronts', frontsOf());
            changed++;
          }
        }
        if (option(BAR, null) && !barNow()) {
          await setOption(BAR, null);
          changed++;
        }
        return changed;
      })
      .everyMinute();
    api.addStrings(() => [
      ...new Set([...frontsOf().flatMap((front) => front.sections.map((section) => section.name)), barNow()?.text ?? ''].filter(Boolean)),
    ]);
    addScreens(api);
  },
} satisfies Plugin;
