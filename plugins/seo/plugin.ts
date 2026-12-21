import { all } from '@/core/db';
import { findMedia, mediaUrl } from '@/core/media';
import { homePath, own } from '@/core/i18n';
import { option } from '@/core/options';
import { excerpt, field, findPost, permalink, postTerms } from '@/core/posts';
import type { Plugin } from '@/core/plugins';
import { siteUrl } from '@/core/render';
import { findUser } from '@/core/users';
import { escapeHtml, plain } from '@/core/util';

const absolute = (address: string): string => (address.startsWith('/') ? siteUrl(address) : address);

export default {
  slug: 'seo', name: 'SEO', version: '1.0.0', author: 'Beziworld Custom Development',
  description: 'Tytuły i opisy dla wyszukiwarek, podgląd w mediach społecznościowych, dane strukturalne i wykluczanie z indeksu.',
  settings: [
    { title: 'Wyszukiwarki', fields: [
      { name: 'separator', label: 'Znak między tytułem a nazwą witryny', type: 'select', required: true, default: '-', options: { '-': '-', '|': '|', '·': '·' } },
      { name: 'home_title', label: 'Tytuł strony głównej', type: 'text', help: 'Puste: nazwa i opis witryny.' }, { name: 'home_description', label: 'Opis strony głównej', type: 'textarea' },
      { name: 'hide_archives', label: 'Nie indeksuj archiwów dat i autorów', type: 'toggle' },
      { name: 'google', label: 'Kod weryfikacyjny Google', type: 'text', help: 'Sama wartość z atrybutu content.' },
    ] },
    { title: 'Media społecznościowe i organizacja', fields: [
      { name: 'image', label: 'Domyślny obraz udostępnień', type: 'image', help: 'Najlepiej 1200 × 630 px.' },
      { name: 'organization', label: 'Nazwa organizacji', type: 'text', help: 'Puste: nazwa witryny.' }, { name: 'logo', label: 'Logo organizacji', type: 'image' },
      { name: 'profiles', label: 'Profile w sieci', type: 'textarea', help: 'Jeden adres w wierszu.' },
    ] },
  ],
  register(api) {
    api.addStrings(() => [api.settings().home_title, api.settings().home_description]);
    api.addPostFields('SEO', [
      { name: 'seo_title', label: 'Tytuł w wynikach wyszukiwania', type: 'text', help: 'Puste: tytuł treści. Najlepiej do 60 znaków.' }, { name: 'seo_description', label: 'Opis', type: 'textarea', help: 'Puste: zajawka. Najlepiej do 155 znaków.' },
      { name: 'seo_image', label: 'Obraz udostępnień', type: 'image', help: 'Puste: obraz wyróżniający.' }, { name: 'seo_noindex', label: 'Nie pokazuj w wyszukiwarkach', type: 'toggle' },
    ]);
    api.addFilter('document.title', async (title, { query }) => {
      const { separator, home_title: home } = api.settings();
      const own = query.post ? await field<string>('seo_title', query.post, '') : query.root ? home : '';
      if (own) return query.root ? own : `${own} ${separator} ${own(option('site_title'))}`;
      return title.replace(/ - (?=[^-]*$)/, ` ${separator} `);
    });
    api.addFilter('head', async (html, { query }) => {
      const settings = api.settings();
      const { post } = query;
      const locked = !!post?.password;
      const home = query.root;
      const description = locked ? '' : ((post && (await field<string>('seo_description', post, ''))) || (home && settings.home_description) || (post ? await excerpt(post, 28) : query.term ? plain(query.term.description) : query.author ? query.author.bio : home ? option('tagline') : '')) as string;
      const image = await findMedia((post && (await field<number>('seo_image', post))) || post?.featured_id || settings.image);
      const title = html.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '';
      const canonical = html.match(/<link rel="canonical" href="([^"]*)"/)?.[1] ?? '';
      const tag = (name: string, content: unknown, key = 'name') => (content ? `<meta ${key}="${name}" content="${escapeHtml(content)}">` : '');
      const parts = [
        tag('description', description.slice(0, 300)), tag('google-site-verification', home && settings.google),
        !html.includes('name="robots"') && ((post && (await field('seo_noindex', post))) || (settings.hide_archives && ['date', 'author'].includes(query.kind))) ? '<meta name="robots" content="noindex">' : '',
      ];
      if (query.kind !== '404' && query.kind !== 'search') {
        parts.push(tag('og:site_name', own(option('site_title')), 'property'), tag('og:type', query.kind === 'single' ? 'article' : 'website', 'property'), `<meta property="og:title" content="${title}">`, tag('og:description', description.slice(0, 300), 'property'), canonical && `<meta property="og:url" content="${canonical}">`);
        if (image) parts.push(tag('og:image', absolute(mediaUrl(image, 'large')), 'property'), tag('og:image:alt', image.alt, 'property'));
        parts.push(tag('twitter:card', image ? 'summary_large_image' : 'summary'));
        const graph: Record<string, any>[] = [];
        const logo = await findMedia(settings.logo ?? option('site_icon'));
        const organization = { '@type': 'Organization', name: settings.organization || own(option('site_title')), url: siteUrl(homePath()), ...(logo ? { logo: absolute(mediaUrl(logo)) } : {}), sameAs: String(settings.profiles ?? '').split('\n').map((line) => line.trim()).filter((line) => /^https?:\/\//.test(line)) };
        if (home) graph.push(organization, { '@type': 'WebSite', name: own(option('site_title')), url: siteUrl(homePath()) });
        if (post && query.kind === 'single' && !locked) {
          const author = await findUser(post.author_id);
          const [category] = await postTerms(post.id, 'category');
          const address = siteUrl(await permalink(post));
          graph.push({ '@type': 'Article', headline: post.title.slice(0, 110), description, datePublished: post.published_at, dateModified: post.updated_at, mainEntityOfPage: address, ...(image ? { image: absolute(mediaUrl(image, 'large')) } : {}), ...(author ? { author: { '@type': 'Person', name: author.name, url: siteUrl(`/autor/${author.slug}/`) } } : {}), publisher: organization });
          graph.push({ '@type': 'BreadcrumbList', itemListElement: [{ name: own(option('site_title')), item: siteUrl(homePath()) }, ...(category ? [{ name: category.name, item: siteUrl(`/${option('category_base')}/${category.slug}/`) }] : []), { name: post.title, item: address }].map((item, index) => ({ '@type': 'ListItem', position: index + 1, ...item })) });
        }
        if (graph.length) parts.push(`<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')}</script>`);
      }
      return `${html}\n${parts.filter(Boolean).join('\n')}`;
    });
    api.addFilter('sitemap', async (items) => {
      const rows = await all("SELECT post_id FROM {post_meta} WHERE name = 'seo_noindex' AND value = 'true'");
      const hidden = new Set(await Promise.all(rows.map(async (row) => { const post = await findPost(row.post_id); return post ? permalink(post) : ''; })));
      return items.filter((item) => !hidden.has(item.path));
    });
  },
} satisfies Plugin;
