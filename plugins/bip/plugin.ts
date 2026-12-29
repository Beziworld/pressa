import { listBackups } from '@/core/archive';
import { labels, language, searchPath, t, withLanguage } from '@/core/i18n';
import { findMedia, imageTag } from '@/core/media';
import type { Plugin } from '@/core/plugins';
import { field, findPost, formatDate, meta, permalink, savePost, setMeta, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml, safeUrl } from '@/core/util';
import { csvLine } from '@/core/csv';
import css from './bip.css?raw';
import { styled as kit } from '../shared/entry';
import { addRequests, REQUEST_TABLES } from './requests';
import {
  entries,
  FIRST,
  FRONT,
  gaps,
  HOME,
  isArchived,
  lastChange,
  nameOf,
  START,
  total,
  treeHtml,
  TYPE,
  WHAT,
  type Change,
  type First,
} from './model';

const e = escapeHtml;
/** Changes shown under one entry; the rest is counted and waits in the sheet. */
const SHOWN = 50;
const moment = (value: string): string => formatDate(value, { dateStyle: 'long', timeStyle: 'short' });
const PARTS: Record<string, string> = labels({
  title: 'tytuł',
  content: 'treść',
  excerpt: 'zajawka',
  slug: 'adres',
  parent_id: 'miejsce w menu',
  featured_id: 'obraz',
  expires_at: 'data wycofania',
  closed: 'kto może czytać',
  password: 'hasło',
  'meta:bip_maker': 'kto wytworzył',
  'meta:bip_made': 'data wytworzenia',
  'meta:bip_unit': 'podmiot',
  'meta:bip_archive': 'archiwum',
  'meta:bip_limited': 'wyłączenie jawności',
});
const [OTHER] = Object.values(labels({ other: 'inne dane' }));
const SILENT = new Set(['updated_at', 'editor_id', 'version', 'working', 'position', 'meta:bip_why']);

export default {
  slug: 'bip',
  name: 'Biuletyn Informacji Publicznej',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Strona podmiotowa BIP: menu przedmiotowe, metryczki, rejestr zmian, archiwum i lista braków.',
  needs: { schedule: true, mail: true },
  tables: REQUEST_TABLES,
  settings: [
    {
      title: 'Podmiot',
      fields: [
        {
          name: 'unit',
          label: 'Nazwa podmiotu',
          type: 'text',
          required: true,
          help: 'Stoi w każdej metryczce jako podmiot, który udostępnia informację.',
        },
        {
          name: 'logo',
          label: 'Znak graficzny BIP',
          type: 'image',
          help: 'Pobierz oficjalny znak ze strony gov.pl/web/bip. Do tego czasu pokażemy sam napis.',
        },
        { name: 'site', label: 'Główna strona podmiotu', type: 'url', help: 'Puste: ta witryna.' },
      ],
    },
    {
      title: 'Redakcja',
      help: 'Co najmniej jedna osoba, do której można napisać i zadzwonić.',
      fields: [
        { name: 'address', label: 'Adres redakcji', type: 'textarea', required: true },
        {
          name: 'people',
          label: 'Osoby redagujące',
          type: 'repeater',
          button: 'Dodaj osobę',
          max: 20,
          fields: [
            { name: 'name', label: 'Imię i nazwisko', type: 'text', required: true },
            { name: 'phone', label: 'Telefon', type: 'text' },
            { name: 'fax', label: 'Faks', type: 'text' },
            { name: 'email', label: 'E-mail', type: 'email' },
          ],
        },
      ],
    },
    {
      title: 'Wnioski o informację publiczną',
      fields: [
        {
          name: 'ask',
          label: 'Przyjmuj wnioski przez stronę',
          type: 'toggle',
          help: 'Formularz wstawisz blokiem „Wniosek o informację publiczną”. Wnioski i terminy odpowiedzi zobaczysz na ekranie Wnioski BIP.',
        },
        { name: 'ask_to', label: 'E-mail dla nowych wniosków', type: 'email', help: 'Pusty: adres administratora witryny.' },
      ],
    },
  ],
  register(api) {
    api.addType({
      name: TYPE,
      label: t('BIP'),
      singular: t('Informacja BIP'),
      slug: 'bip',
      hierarchical: true,
      archive: false,
      supports: ['editor', 'revisions'],
      taxonomies: [],
    });
    api.addPostFields(
      'Metryczka BIP',
      [
        { name: 'bip_maker', label: 'Kto wytworzył informację albo odpowiada za jej treść', type: 'text', required: true },
        { name: 'bip_made', label: 'Data wytworzenia', type: 'date', required: true },
        { name: 'bip_unit', label: 'Podmiot udostępniający', type: 'text', help: 'Puste: podmiot z ustawień.' },
        { name: 'bip_why', label: 'Powód tej zmiany', type: 'text', help: 'Trafi do publicznego rejestru zmian przy najbliższym zapisie.' },
        { name: 'bip_archive', label: 'Informacja archiwalna', type: 'toggle', help: 'Zniknie z menu i dostanie dopisek. Adres zostaje.' },
        { name: 'bip_limited', label: 'Wyłączono jawność części informacji', type: 'toggle' },
        { name: 'bip_limit_scope', label: 'Zakres wyłączenia', type: 'textarea' },
        { name: 'bip_limit_law', label: 'Podstawa prawna wyłączenia', type: 'text' },
        { name: 'bip_limit_who', label: 'Kto wyłączył jawność', type: 'text' },
        {
          name: 'bip_limit_for',
          label: 'W czyim interesie',
          type: 'text',
          help: 'Gdy chodzi o prywatność osoby albo tajemnicę przedsiębiorcy.',
        },
      ],
      { types: [TYPE] },
    );

    /* Changes, written down by the site itself */
    const note = (post: Post, change: Omit<Change, 'post' | 'title'>): Promise<number> =>
      api.records.add('change', { post: post.id, title: post.title, ...change } satisfies Change, String(post.id));
    api.addAction('post.saved', async (post, previous, _address, changed = []) => {
      if (post.type !== TYPE) return;
      const values = await meta(post.id);
      const [now, before] = [post.status === 'publish', previous?.status === 'publish'];
      const by = await nameOf(post.editor_id ?? post.author_id);
      const why = String(values.bip_why ?? '');
      if (now && !before) {
        const first = await field<First | null>(FIRST, post.id, null);
        if (!first) await setMeta(post.id, FIRST, { at: new Date().toISOString(), by } satisfies First);
        await note(post, { what: first ? 'back' : 'made', parts: [], by, why });
      } else if (!now && before) await note(post, { what: 'gone', parts: [], by, why });
      else if (now) {
        const parts = [
          ...new Set(changed.filter((name) => !SILENT.has(name) && !name.startsWith('meta:_')).map((name) => PARTS[name] ?? OTHER)),
        ];
        if (parts.length) await note(post, { what: 'changed', parts, by, why });
      }
      // The reason belongs to one save, so the next one does not repeat it.
      if (why && (now || before)) await setMeta(post.id, 'bip_why', '');
    });
    api.addAction('post.trashed', async (post) => {
      if (post.type === TYPE && post.status === 'publish')
        await note(post, { what: 'gone', parts: [], by: await nameOf(post.editor_id ?? post.author_id), why: '' });
    });

    const row = (item: { data: Change; created_at: string }, title = false): string =>
      `<tr><td>${e(moment(item.created_at))}</td>${title ? `<td>${e(item.data.title)}</td>` : ''}<td>${e(WHAT[item.data.what]())}${item.data.parts.length ? `: ${e(item.data.parts.map((part) => t(part)).join(', '))}` : ''}${item.data.why ? `<br><small>${e(item.data.why)}</small>` : ''}</td><td>${e(item.data.by)}</td></tr>`;
    const table = (rows: { data: Change; created_at: string }[], title = false): string =>
      `<div class="table-scroll" tabindex="0" role="region" aria-label="${e(t('Rejestr zmian'))}"><table><thead><tr><th scope="col">${t('Kiedy')}</th>${title ? `<th scope="col">${t('Informacja')}</th>` : ''}<th scope="col">${t('Co się zmieniło')}</th><th scope="col">${t('Kto')}</th></tr></thead><tbody>${rows.map((item) => row(item, title)).join('')}</tbody></table></div>`;

    /** A link to the whole register as a sheet, with a word about it when the table shows only a part. */
    const exportHtml = (part: boolean, query = ''): string =>
      `<p>${part ? `${t('Tu są tylko najnowsze zmiany.')} ` : ''}<a href="/pressa/bip/rejestr-zmian.csv${query}" download>${t('Pobierz pełny rejestr zmian (CSV)')}</a></p>`;
    api.addRoute('rejestr-zmian.csv', async ({ url }) => {
      const id = url.searchParams.get('post');
      const post = id === null ? null : await findPost(Number(id) || 0);
      if (id !== null && (post?.type !== TYPE || post.status !== 'publish' || post.password || post.closed))
        return new Response(null, { status: 404 });
      const ref = post ? { ref: String(post.id) } : {};
      const seen = new Set<number>();
      const code = language();
      const text = new TextEncoder();
      let at = 1;
      const line = (cells: string[]): Uint8Array => text.encode(csvLine(cells));
      // The register of a large office has tens of thousands of rows, so it goes out in parts.
      return new Response(
        new ReadableStream({
          start: (sheet) =>
            sheet.enqueue(
              text.encode(`\uFEFF${csvLine([t('Kiedy'), t('Informacja'), t('Co się stało'), t('Co się zmieniło'), t('Powód'), t('Kto')])}`),
            ),
          // Parts are asked for after the answer has begun, when the language of the visit is no longer known.
          pull: (sheet) =>
            withLanguage(code, true, async () => {
              const rows = await api.records.list<Change>('change', { ...ref, page: at++, perPage: 500 });
              // A change written down meanwhile moves the rest by a row, which must not be repeated.
              for (const { id: number, data, created_at } of rows.filter((item) => item.data && !seen.has(item.id))) {
                seen.add(number);
                sheet.enqueue(
                  line([
                    moment(created_at),
                    data.title,
                    WHAT[data.what](),
                    data.parts.map((part) => t(part)).join(', '),
                    data.why,
                    data.by,
                  ]),
                );
              }
              if (rows.length < 500) sheet.close();
            }),
        }),
        {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="rejestr-zmian${post ? `-${post.id}` : ''}.csv"`,
            'Cache-Control': 'no-store',
          },
        },
      );
    });
    kit(api);

    /* What visitors see */
    const mark = async (): Promise<string> => {
      const { logo } = api.settings();
      return (await findMedia(logo))
        ? await imageTag(logo, { size: 'medium', alt: t('Biuletyn Informacji Publicznej') })
        : `<strong>${t('Biuletyn Informacji Publicznej')}</strong>`;
    };
    const bar = async (): Promise<string> => {
      const { site, unit } = api.settings();
      return `<div class="bip-bar"><a href="${HOME}">${await mark()}</a><a href="/bip/">${t('Menu przedmiotowe')}</a><a href="${e(safeUrl(site ?? '') || siteUrl('/'))}">${e(unit || t('Strona główna'))}</a><form action="${e(searchPath())}" role="search"><input type="search" name="q" aria-label="${t('Szukaj w BIP')}" placeholder="${t('Szukaj w BIP')}" required><input type="hidden" name="type" value="${TYPE}"><button>${t('Szukaj')}</button></form></div>`;
    };
    async function card(post: Post): Promise<string> {
      const values = await meta(post.id);
      const first = values[FIRST] as First | undefined;
      const { unit } = api.settings();
      const changes = await api.records.list<Change>('change', { ref: String(post.id), perPage: SHOWN });
      const total = changes.length < SHOWN ? changes.length : await api.records.count('change', { ref: String(post.id) });
      const last = changes[0];
      const lines: [string, string][] = [
        [t('Podmiot udostępniający'), values.bip_unit || unit],
        [t('Wytworzył lub odpowiada za treść'), values.bip_maker],
        [t('Data wytworzenia'), values.bip_made ? formatDate(values.bip_made, { dateStyle: 'long' }) : ''],
        [t('Udostępnił w BIP'), first?.by ?? ''],
        [t('Czas udostępnienia'), first ? moment(first.at) : ''],
        ...(last && last.data.what !== 'made'
          ? [[t('Ostatnia zmiana'), `${moment(last.created_at)}, ${last.data.by}`] as [string, string]]
          : []),
      ];
      return `<section class="bip-card" aria-labelledby="bip-card"><h2 id="bip-card">${t('Metryczka')}</h2><dl>${lines
        .filter(([, value]) => value)
        .map(([label, value]) => `<dt>${label}</dt><dd>${e(value)}</dd>`)
        .join(
          '',
        )}</dl>${changes.length ? `<details><summary>${t('Rejestr zmian ({count})', { count: total })}</summary>${table(changes)}${exportHtml(total > changes.length, `?post=${post.id}`)}</details>` : ''}</section>`;
    }
    api.addFilter('content', async (html, post) => {
      if (post?.type !== TYPE) return html;
      const values = await meta(post.id);
      const old = isArchived(values)
        ? `<p class="bip-old"><strong>${t('Informacja archiwalna.')}</strong> ${t('Mogła stracić aktualność.')}</p>`
        : '';
      const limit = values.bip_limited
        ? `<div class="bip-limit"><p><strong>${t('Wyłączono jawność części tej informacji.')}</strong></p>${[
            [t('Zakres'), values.bip_limit_scope],
            [t('Podstawa prawna'), values.bip_limit_law],
            [t('Wyłączył'), values.bip_limit_who],
            [t('W interesie'), values.bip_limit_for],
          ]
            .filter(([, value]) => value)
            .map(([label, value]) => `<p>${label}: ${e(value)}</p>`)
            .join('')}</div>`
        : '';
      return `<style>${css}</style>${await bar()}${old}${limit}${html}${await card(post)}`;
    });
    const styled = (html: string): string => `<style>${css}</style>${html}`;
    api.addBlock({
      name: 'bip-menu',
      label: 'Menu przedmiotowe BIP',
      icon: 'tree',
      category: 'dynamic',
      description: 'Wszystkie informacje BIP w układzie tematów.',
      fields: [],
      render: async () => styled(`<nav class="bip-menu" aria-label="${t('Menu przedmiotowe')}">${await treeHtml()}</nav>`),
    });
    api.addBlock({
      name: 'bip-link',
      label: 'Odnośnik do BIP',
      icon: 'external',
      category: 'dynamic',
      description: 'Znak BIP na stronę główną podmiotu.',
      fields: [],
      render: async () => `<p><a href="/bip/">${await mark()}</a></p>`,
    });
    api.addBlock({
      name: 'bip-office',
      label: 'Redakcja BIP',
      icon: 'user',
      category: 'dynamic',
      description: 'Adres i osoby z ustawień wtyczki.',
      fields: [],
      render: () => {
        const { unit, address, people = [] } = api.settings();
        return `<p><strong>${e(unit)}</strong><br>${e(address ?? '').replace(/\n/g, '<br>')}</p>${people.map((person: Record<string, string>) => `<p><strong>${e(person.name)}</strong>${person.phone ? `<br>${t('Telefon')}: ${e(person.phone)}` : ''}${person.fax ? `<br>${t('Faks')}: ${e(person.fax)}` : ''}${person.email ? `<br>${t('E-mail')}: <a href="mailto:${e(person.email)}">${e(person.email)}</a>` : ''}</p>`).join('')}`;
      },
    });
    api.addBlock({
      name: 'bip-changes',
      label: 'Rejestr zmian BIP',
      icon: 'history',
      category: 'dynamic',
      description: 'Ostatnie zmiany we wszystkich informacjach.',
      fields: [{ name: 'count', label: 'Liczba zmian', type: 'number', default: 100, min: 10, max: 500 }],
      render: async (item) => {
        const rows = await api.records.list<Change>('change', { perPage: item.count });
        return rows.length
          ? `${table(rows, true)}${exportHtml(rows.length >= item.count && (await api.records.count('change')) > rows.length)}`
          : `<p>${t('Nie ma jeszcze żadnych zmian.')}</p>`;
      },
    });
    api.addBlock({
      name: 'bip-archive',
      label: 'Archiwum BIP',
      icon: 'archive',
      category: 'dynamic',
      description: 'Informacje oznaczone jako archiwalne.',
      fields: [],
      render: async () => {
        const rows = (
          await Promise.all(
            (await entries()).map(async (post) =>
              isArchived(await meta(post.id)) ? `<li><a href="${e(await permalink(post))}">${e(post.title)}</a></li>` : '',
            ),
          )
        ).join('');
        return rows ? `<ul>${rows}</ul>` : `<p>${t('Archiwum jest puste.')}</p>`;
      },
    });

    // The short address of the bulletin leads to the page with its subjects.
    api.addFilter('request', async (response, url) => {
      if (response || !/^\/bip\/?$/.test(url.pathname)) return response;
      const front = (await entries()).find((post) => post.slug === FRONT);
      return front ? new Response(null, { status: 302, headers: { Location: await permalink(front) } }) : null;
    });

    /* The panel */
    api.addScreen({
      slug: 'check',
      label: 'BIP',
      icon: 'logos',
      group: 'content',
      capability: 'manage_options',
      actions: {
        start: async (_, { user }) => {
          const known = new Set((await entries()).map((post) => post.slug));
          let made = 0;
          for (const [index, item] of START.entries())
            if (!known.has(`bip-${item.slug}`)) {
              await savePost(
                {
                  type: TYPE,
                  title: item.title,
                  slug: `bip-${item.slug}`,
                  content: item.text,
                  status: 'draft',
                  author_id: user.id,
                  position: index + 1,
                  meta: { bip_maker: user.name, bip_made: new Date().toISOString().slice(0, 10) },
                },
                undefined,
                user.id,
              );
              made++;
            }
          return t('Dodane szkice: {count}. Uzupełnij je i opublikuj.', { count: made });
        },
      },
      render: async () => {
        const { unit, logo, address, people = [] } = api.settings();
        const list = await entries();
        const slugs = new Set(list.map((post) => post.slug));
        const wrong = (await Promise.all(list.map(async (post) => ({ post, lacks: gaps(await meta(post.id)) })))).filter(
          ({ lacks }) => lacks.length,
        );
        const [changed, copy] = [
          await lastChange(),
          listBackups()
            .map((item) => item.created)
            .sort()
            .at(-1) ?? '',
        ];
        const copied = !changed || (!!copy && (copy >= changed || Date.parse(changed) > Date.now() - 864e5));
        const points: [boolean, string, string, string][] = [
          [!!unit, t('Nazwa podmiotu'), '/admin/plugins/bip', t('Ustawienia')],
          [!!(await findMedia(logo)), t('Znak graficzny BIP w górnej części strony'), '/admin/plugins/bip', t('Ustawienia')],
          [!!address, t('Adres redakcji'), '/admin/plugins/bip', t('Ustawienia')],
          [
            people.some((person: Record<string, string>) => person.name && person.phone && person.email),
            t('Osoba redagująca z telefonem i adresem e-mail'),
            '/admin/plugins/bip',
            t('Ustawienia'),
          ],
          [slugs.has('bip-instrukcja'), t('Instrukcja korzystania z BIP'), '/admin/content/bip', t('Treści BIP')],
          [slugs.has('bip-redakcja'), t('Strona redakcji'), '/admin/content/bip', t('Treści BIP')],
          [slugs.has('bip-nieudostepnione'), t('Jak uzyskać informacje, których tu nie ma'), '/admin/content/bip', t('Treści BIP')],
          [!wrong.length, t('Pełne metryczki wszystkich informacji'), '#gaps', t('Lista')],
          ...(api.settings().ask
            ? [
                [!(await late()), t('Odpowiedzi na wnioski w terminie'), '/admin/x/bip/requests', t('Wnioski')] as [
                  boolean,
                  string,
                  string,
                  string,
                ],
              ]
            : []),
          [copied, t('Kopia zapasowa nie później niż dobę po zmianie'), '/admin/plugins/backup', t('Kopie')],
        ];
        const changes = await api.records.list<Change>('change', { perPage: 30 });
        return `<p class="muted">${t('Sprawdzamy to, co da się sprawdzić w programie. Czy treści są pełne i aktualne, ocenia redakcja. Adres strony zgłoś też na gov.pl/web/bip.')}</p>
          <section class="panel"><h2>${t('Wymagania')}</h2><ul class="plain-list">${points.map(([good, label, url, link]) => `<li><span class="status ${good ? 'ok' : 'pending'}">${label}</span>${good ? '' : `<a href="${url}">${link}</a>`}</li>`).join('')}</ul></section>
          ${(await total()) < 5 ? `<section class="panel"><h2>${t('Układ na początek')}</h2><p class="muted">${t('Dodamy szkice tematów, których potrzebuje większość podmiotów. Istniejących nie zmienimy.')}</p><form method="post"><button class="primary" name="_action" value="start">${t('Dodaj szkice')}</button></form></section>` : ''}
          ${
            wrong.length
              ? `<section class="panel" id="gaps"><h2>${t('Braki w metryczkach')}</h2><ul class="plain-list">${wrong
                  .slice(0, 100)
                  .map(
                    ({ post, lacks }) =>
                      `<li><span><a href="/admin/content/bip/${post.id}">${e(post.title)}</a><br><small>${e(lacks.join(', '))}</small></span></li>`,
                  )
                  .join('')}</ul></section>`
              : ''
          }
          <section class="panel"><h2>${t('Ostatnie zmiany')}</h2>${changes.length ? table(changes, true).replace('<table>', '<table class="list">').replace('table-scroll', 'table-wrap') + exportHtml(false) : `<p class="muted">${t('Nie ma jeszcze żadnych zmian.')}</p>`}</section>`;
      },
    });
    const late = addRequests(api);
  },
} satisfies Plugin;
