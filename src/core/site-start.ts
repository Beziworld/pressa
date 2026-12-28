import { all } from './db.ts';
import { labels, t } from './i18n.ts';
import { fillKit, kitOf, startPlugins } from './site-kits.ts';
import { isColor } from './colors.ts';
import { library, readyPages } from './library.ts';
import { findMedia, mediaUrl } from './media.ts';
import { saveMenu } from './menus.ts';
import { option, setOption } from './options.ts';
import { permalink, savePost, type Post } from './posts.ts';
import { cover, clearSamples } from './samples.ts';
import { activeTheme, optionFields, switchTheme, themes } from './themes.ts';
import { escapeHtml } from './util.ts';

/** A site to begin with, made from a few answers: pages out of ready sections, a menu, a look. Everything in it is ordinary content. */
export interface Kind {
  id: string;
  label: string;
  icon: string;
  theme: string;
  color: string;
  /** Ready pages; the first one becomes the front page. */ pages: string[];
  blog?: boolean;
}
const NAMES: Record<string, string> = labels({
  company: 'Firma lub usługi',
  person: 'Osoba lub freelancer',
  restaurant: 'Restauracja lub kawiarnia',
  school: 'Szkoła lub kursy',
  doctor: 'Gabinet',
  ngo: 'Fundacja lub stowarzyszenie',
  event: 'Wydarzenie',
  blog: 'Blog lub magazyn',
  product: 'Jeden produkt',
  estate: 'Biuro nieruchomości',
  office: 'Urząd lub instytucja',
  parish: 'Parafia',
  hotel: 'Hotel lub pensjonat',
  workshop: 'Warsztat i naprawy',
  law: 'Kancelaria lub biuro',
  club: 'Klub sportowy',
  jobs: 'Oferty pracy',
  directory: 'Katalog firm',
  photo: 'Fotograf',
  artist: 'Twórca lub zespół',
});
const TITLES: Record<string, string> = labels({
  about: 'O nas',
  services: 'Usługi',
  service: 'Usługa',
  pricing: 'Cennik',
  contact: 'Kontakt',
  team: 'Zespół',
  portfolio: 'Realizacje',
  menu: 'Menu',
  course: 'Kurs',
  faq: 'Pytania',
  booking: 'Rezerwacje',
  project: 'Realizacja',
});
export const kinds = (): Kind[] => {
  const list: Omit<Kind, 'label'>[] = [
    { id: 'company', icon: 'job', theme: 'one', color: '#2145d6', pages: ['company', 'services', 'pricing', 'about', 'contact'] },
    { id: 'person', icon: 'user', theme: 'studio', color: '#0a6b4d', pages: ['portfolio', 'services', 'about', 'contact'] },
    { id: 'restaurant', icon: 'recipe', theme: 'table', color: '#a3341c', pages: ['restaurant', 'menu', 'about', 'contact'] },
    { id: 'school', icon: 'post', theme: 'class', color: '#1f5fae', pages: ['school', 'course', 'team', 'contact'] },
    { id: 'doctor', icon: 'shield', theme: 'practice', color: '#0b6b74', pages: ['doctor', 'team', 'pricing', 'contact'] },
    { id: 'ngo', icon: 'users', theme: 'one', color: '#8a2b6e', pages: ['ngo', 'about', 'contact'], blog: true },
    { id: 'event', icon: 'calendar', theme: 'stage', color: '#b0301f', pages: ['event', 'faq', 'contact'] },
    { id: 'blog', icon: 'news', theme: 'paper', color: '#8a2b0e', pages: ['blog', 'about', 'contact'], blog: true },
    { id: 'product', icon: 'star', theme: 'one', color: '#5a32c8', pages: ['product', 'pricing', 'faq', 'contact'] },
    { id: 'estate', icon: 'map', theme: 'one', color: '#1d5c4a', pages: ['company', 'about', 'contact'] },
    { id: 'office', icon: 'logos', theme: 'class', color: '#1b4d89', pages: ['company', 'about', 'contact'], blog: true },
    { id: 'parish', icon: 'calendar', theme: 'class', color: '#6b3fa0', pages: ['company', 'about', 'contact'], blog: true },
    { id: 'hotel', icon: 'moon', theme: 'practice', color: '#7a4b00', pages: ['company', 'about', 'contact'] },
    { id: 'workshop', icon: 'wrench', theme: 'one', color: '#a3341c', pages: ['company', 'services', 'about', 'contact'] },
    { id: 'law', icon: 'shield', theme: 'practice', color: '#1c2b4a', pages: ['company', 'services', 'about', 'contact'], blog: true },
    { id: 'club', icon: 'star', theme: 'stage', color: '#0b6644', pages: ['company', 'about', 'contact'], blog: true },
    { id: 'jobs', icon: 'job', theme: 'one', color: '#2145d6', pages: ['company', 'about', 'contact'] },
    { id: 'directory', icon: 'pages', theme: 'market', color: '#5a32c8', pages: ['company', 'about', 'contact'] },
    { id: 'photo', icon: 'gallery', theme: 'studio', color: '#14182a', pages: ['portfolio', 'pricing', 'about', 'contact'] },
    { id: 'artist', icon: 'audio', theme: 'studio', color: '#a12b6b', pages: ['portfolio', 'about', 'contact'], blog: true },
  ];
  return list.map((kind) => ({
    ...kind,
    label: NAMES[kind.id],
    theme: themes().some((theme) => theme.slug === kind.theme) ? kind.theme : 'one',
  }));
};
export const pageTitle = (id: string): string => TITLES[id] ?? readyPages().find((page) => page.id === id)?.label ?? id;
/** Pages that can be added to any kind of site, for the list of choices. */
export const choices = (): { id: string; label: string; about: string }[] =>
  ['about', 'services', 'pricing', 'portfolio', 'team', 'menu', 'course', 'booking', 'faq', 'contact'].flatMap((id) => {
    const page = readyPages().find((item) => item.id === id);
    return page ? [{ id, label: pageTitle(id), about: page.about }] : [];
  });

export interface Answers {
  kind: string;
  title: string;
  tagline: string;
  phone: string;
  email: string;
  address: string;
  color: string;
  theme: string;
  pages: string[];
  blog: boolean;
  clear: boolean;
  closed: boolean;
}
/** Puts the answers in the places of samples, and pictures where sections wait for them. */
async function fill(html: string, answers: Answers, pictures: string[]): Promise<string> {
  let at = 0;
  const image = (): string => {
    const src = pictures[at++ % pictures.length];
    return `<img src="${escapeHtml(src)}" alt="">`;
  };
  const replace = (text: string, value: string): void => {
    if (value) html = html.replaceAll(escapeHtml(text), escapeHtml(value));
  };
  replace(t('Ulica 1, 00-000 Miasto'), answers.address);
  replace('+48 000 000 000', answers.phone);
  replace('kontakt@example.com', answers.email);
  return html
    .replace(/<figure class="block-image([^"]*)"><img>/g, (_, look: string) => `<figure class="block-image${look}">${image()}`)
    .replace(
      /<div class="(block-gallery[^"]*)"><\/div>/g,
      (_, look: string) => `<div class="${look}">${Array.from({ length: Number(/cols-(\d)/.exec(look)?.[1] ?? 3) }, image).join('')}</div>`,
    )
    .replace(/<div class="(block-media[^"]*)"><div>/g, (_, look: string) => `<div class="${look}">${image()}<div>`);
}
export async function startSite(answers: Answers, author: number): Promise<{ pages: Post[]; cleared: number[] }> {
  const kind = kinds().find((item) => item.id === answers.kind);
  if (!kind) throw new Error('Wybierz, jaka to witryna.');
  if (!answers.title.trim()) throw new Error('Podaj nazwę witryny.');
  const sections = new Map(library().map((section) => [section.id, section.html]));
  const wanted = [
    kind.pages[0],
    ...new Set(answers.pages.filter((id) => id !== kind.pages[0] && readyPages().some((page) => page.id === id))),
  ].slice(0, 12);
  const cleared = answers.clear ? await clearSamples() : [];
  const kit = kitOf(kind.id);
  if (kit) await startPlugins(kit);
  const pictures = await Promise.all([0, 2, 3, 5].map(async (index) => mediaUrl(await findMedia(await cover(index, author)), 'large')));
  const pages: Post[] = [];
  for (const [index, id] of wanted.entries()) {
    const html = (readyPages().find((page) => page.id === id)?.sections ?? []).map((section) => sections.get(section) ?? '').join('');
    // The sentence about the site is its first heading, whatever the section says there.
    const own =
      !index && answers.tagline
        ? html.replace(
            /(<h[12][^>]*>)[\s\S]*?(<\/h[12]>)/,
            (_, open: string, close: string) => `${open}${escapeHtml(answers.tagline)}${close}`,
          )
        : html;
    pages.push(
      await savePost(
        {
          type: 'page',
          status: 'publish',
          title: index ? pageTitle(id) : t('Strona główna'),
          content: await fill(own, answers, [...pictures.slice(index % 4), ...pictures.slice(0, index % 4)]),
          comments_open: 0,
          position: index,
          template: 'landing',
        },
        undefined,
        author,
      ),
    );
  }
  for (const extra of kit?.pages ?? []) {
    // A page of the kit takes the place of the general one with the same name.
    const same = pages.find((page, index) => index > 0 && page.title === extra.title);
    if (same) pages[pages.indexOf(same)] = await savePost({ content: extra.html }, same.id, author);
    else
      pages.push(
        await savePost(
          { type: 'page', status: 'publish', title: extra.title, content: extra.html, comments_open: 0, position: pages.length },
          undefined,
          author,
        ),
      );
  }
  if (kit) await fillKit(kit, author);
  await setOption('front_page', pages[0].id);
  const blog = answers.blog
    ? await savePost(
        { type: 'page', status: 'publish', title: t('Aktualności'), content: '', comments_open: 0, position: pages.length },
        undefined,
        author,
      )
    : null;
  if (blog) {
    await setOption('posts_page', blog.id);
    pages.push(blog);
  }
  const item = { kind: 'post', ref: null as number | null, url: '', label: '', blank: false, depth: 0 };
  const menu = await saveMenu(
    t('Menu główne'),
    pages.slice(1).map((page) => ({ ...item, ref: page.id })),
  );
  await setOption('menu_locations', { ...option('menu_locations'), primary: menu, footer: menu });
  await setOption('site_title', answers.title.trim().slice(0, 120));
  await setOption('tagline', answers.tagline.trim().slice(0, 200));
  const theme = themes().find((candidate) => candidate.slug === answers.theme)?.slug ?? kind.theme;
  if (option('theme') !== theme) await switchTheme(theme, true);
  const contact = pages[wanted.indexOf('contact')];
  const fields = optionFields(activeTheme(theme));
  await setOption(`theme_${theme}`, {
    ...option(`theme_${theme}`, {}),
    ...(isColor(answers.color) && fields.some((field) => field.name === 'accent') ? { accent: answers.color } : {}),
    ...(contact && fields.some((field) => field.name === 'cta')
      ? { cta: { url: await permalink(contact), label: contact.title, target: '' } }
      : {}),
  });
  if (answers.closed) await setOption('maintenance', true);
  await setOption('site_started', true);
  return { pages, cleared };
}
/** A new site that still has only samples, or nothing at all. */
export async function isFresh(): Promise<boolean> {
  if (option('site_started', false)) return false;
  // A site with many entries has begun long ago, so there is no need to look through them.
  const some = await all("SELECT version FROM {posts} WHERE status != 'trash' AND type IN ('post', 'page') LIMIT 60");
  return some.length < 60 && some.every((row) => Number(row.version) <= 1);
}
