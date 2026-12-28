import { language, t } from '@/core/i18n';
import { imageTag } from '@/core/media';
import type { Field } from '@/core/fields';
import type { Plugin } from '@/core/plugins';
import { findPost, meta, permalink, postTerms, queryPosts, terms } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { around, describe, entries, facts, say, styled } from '../shared/entry';

const PERSON = 'person';
const GROUP = 'person_group';
const FIELDS: Field[] = [
  { name: 'pe_role', label: 'Stanowisko albo tytuł', type: 'text', placeholder: 'lekarz dentysta' },
  { name: 'pe_scope', label: 'Czym się zajmuje', type: 'text', help: 'Po przecinku, na przykład: prawo rodzinne, spadki.' },
  { name: 'pe_number', label: 'Numer uprawnień', type: 'text', placeholder: 'PWZ 1234567' },
  { name: 'pe_phone', label: 'Telefon', type: 'text' },
  { name: 'pe_mail', label: 'E-mail', type: 'email' },
  { name: 'pe_room', label: 'Gdzie przyjmuje', type: 'text' },
  { name: 'pe_hours', label: 'Kiedy przyjmuje', type: 'textarea' },
  { name: 'pe_langs', label: 'Języki', type: 'text', placeholder: 'polski, angielski' },
  {
    name: 'pe_services',
    label: 'Usługi, na które można się umówić',
    type: 'relationship',
    postType: 'service',
    help: 'Z wtyczki Rezerwacje. Na stronie osoby pojawią się przyciski.',
  },
  { name: 'pe_user', label: 'Konto autora', type: 'user', inner: true, help: 'Na stronie osoby pojawią się jej publikacje.' },
];
const text = (value: unknown): string => String(value ?? '').trim();

export default {
  slug: 'people',
  name: 'Ludzie',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Strony osób: specjaliści gabinetu, prawnicy, nauczyciele, agenci. Z dyżurami, wizytówką do telefonu i publikacjami.',
  register(api) {
    api.addType({
      name: PERSON,
      label: t('Osoby'),
      singular: t('Osoba'),
      slug: 'osoby',
      archive: true,
      supports: ['editor', 'excerpt', 'thumbnail', 'revisions'],
      taxonomies: [GROUP],
    });
    api.addTaxonomy({ name: GROUP, label: t('Zespoły'), singular: t('Zespół'), slug: 'zespol', hierarchical: true });
    api.addPostFields('Osoba', FIELDS, { types: [PERSON] });
    styled(api, '.pe-card p{margin:.2em 0}.pe-card h3{margin:.5em 0 0}.pe-do{display:flex;flex-wrap:wrap;gap:10px}');
    around(api, PERSON, async (post, values) => {
      const services = await Promise.all(
        [values.pe_services ?? []].flat().map(async (id: unknown) => {
          const service = await findPost(Number(id));
          return service?.status === 'publish'
            ? `<a class="kit-button" href="${escapeHtml(await permalink(service))}">${say('Umów: {title}', { title: service.title })}</a>`
            : '';
        }),
      );
      const writer = Number(values.pe_user);
      const works = writer ? (await queryPosts({ type: 'post', author: writer, perPage: 10 })).posts : [];
      return {
        before: await facts(
          FIELDS.filter((field) => !['pe_services', 'pe_user'].includes(field.name)),
          values,
        ),
        after: `<div class="pe-do">${services.join('')}${text(values.pe_phone) || text(values.pe_mail) ? `<a class="kit-button" href="/pressa/people/card?id=${post.id}" download>${say('Zapisz kontakt w telefonie')}</a>` : ''}</div>${works.length ? `<h2>${say('Publikacje')}</h2><ul>${(await Promise.all(works.map(async (work) => `<li><a href="${escapeHtml(await permalink(work))}">${escapeHtml(work.title)}</a></li>`))).join('')}</ul>` : ''}`,
      };
    });
    describe(api, PERSON, (post, values, url, image) => ({
      '@type': 'Person',
      name: post.title,
      url,
      jobTitle: text(values.pe_role) || undefined,
      telephone: text(values.pe_phone) || undefined,
      email: text(values.pe_mail) || undefined,
      knowsAbout: text(values.pe_scope)
        ? text(values.pe_scope)
            .split(',')
            .map((item) => item.trim())
        : undefined,
      knowsLanguage: text(values.pe_langs)
        ? text(values.pe_langs)
            .split(',')
            .map((item) => item.trim())
        : undefined,
      ...(image ? { image } : {}),
      worksFor: { '@id': `${siteUrl('/')}#organization` },
    }));
    api.addBlock({
      name: 'people-list',
      label: 'Ludzie',
      icon: 'users',
      category: 'dynamic',
      description: 'Karty osób z wybranego zespołu.',
      keywords: 'zespół specjaliści pracownicy lekarze nauczyciele',
      fields: [
        { name: 'group', label: 'Zespół', type: 'term', taxonomy: GROUP, help: 'Pusty: wszyscy.' },
        { name: 'split', label: 'Podziel na zespoły', type: 'toggle' },
      ],
      render: async (attributes) => {
        const all = await Promise.all(
          (await entries(PERSON)).map(async (item) => ({
            ...item,
            groups: (await postTerms(item.post.id, GROUP)).map((term) => Number(term.id)),
          })),
        );
        const card = async ({ post, values }: (typeof all)[number]): Promise<string> => {
          const href = escapeHtml(await permalink(post));
          return `<li class="pe-card">${post.featured_id ? `<a href="${href}" tabindex="-1" aria-hidden="true">${await imageTag(post.featured_id, { size: 'medium', sizes: '(min-width: 900px) 300px, 100vw', alt: '' })}</a>` : ''}<h3><a href="${href}">${escapeHtml(post.title)}</a></h3>${text(values.pe_role) ? `<p>${escapeHtml(text(values.pe_role))}</p>` : ''}${text(values.pe_scope) ? `<p><small>${escapeHtml(text(values.pe_scope))}</small></p>` : ''}</li>`;
        };
        const list = async (items: typeof all): Promise<string> =>
          `<ul class="kit-cards">${(await Promise.all(items.map(card))).join('')}</ul>`;
        const only = Number(attributes.group);
        if (only) return list(all.filter((item) => item.groups.includes(only)));
        if (!attributes.split) return all.length ? list(all) : `<p>${say('Nie ma tu jeszcze żadnych osób.')}</p>`;
        return (
          await Promise.all(
            (await terms(GROUP)).map(async (term) => {
              const items = all.filter((item) => item.groups.includes(Number(term.id)));
              return items.length ? `<h2>${escapeHtml(term.name)}</h2>${await list(items)}` : '';
            }),
          )
        ).join('');
      },
    });
    api.addRoute('card', async ({ url }) => {
      const post = await findPost(Number(url.searchParams.get('id')));
      if (post?.type !== PERSON || post.status !== 'publish' || post.password || post.closed) return new Response(null, { status: 404 });
      const values = await meta(post.id);
      const safe = (value: unknown): string =>
        text(value)
          .replace(/[\\;,]/g, '\\$&')
          .replace(/\r?\n/g, '\\n');
      const lines = [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `FN:${safe(post.title)}`,
        `N:${safe(post.title.split(' ').slice(1).join(' '))};${safe(post.title.split(' ')[0])};;;`,
        `ORG:${safe((await import('@/core/options')).option('site_title'))}`,
        ...(text(values.pe_role) ? [`TITLE:${safe(values.pe_role)}`] : []),
        ...(text(values.pe_phone) ? [`TEL;TYPE=WORK:${safe(values.pe_phone)}`] : []),
        ...(text(values.pe_mail) ? [`EMAIL:${safe(values.pe_mail)}`] : []),
        `URL:${siteUrl(await permalink(post))}`,
        'END:VCARD',
        '',
      ];
      return new Response(lines.join('\r\n'), {
        headers: {
          'Content-Type': 'text/vcard; charset=utf-8',
          'Content-Disposition': `attachment; filename="${post.slug || 'kontakt'}.vcf"`,
          'Content-Language': language(),
        },
      });
    });
  },
} satisfies Plugin;
