import sharp from 'sharp';
import { all, get } from './db.ts';
import { mainLanguage } from './i18n.ts';
import { mediaUses } from './media-uses.ts';
import { findMedia, mediaUrl, storeFile, trashMedia } from './media.ts';
import { saveMenu } from './menus.ts';
import { option, setOption } from './options.ts';
import { slugify } from './util.ts';
import { wordsIn } from './samples-words.ts';
import { deleteTerm, findPost, savePost, saveTerm, termIds, trashPost, type Post } from './posts.ts';

const INK = { blue: '#3f78ff', red: '#ff7396', yellow: '#ffd43d', dark: '#22305c', paper: '#eef2fb', mint: '#b4ecdc' };
type Ink = keyof typeof INK;
const circle = (x: number, y: number, r: number, ink: Ink): string => `<circle cx="${x}" cy="${y}" r="${r}" fill="${INK[ink]}"/>`;
const rect = (x: number, y: number, w: number, h: number, ink: Ink, turn = 0): string =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${INK[ink]}" transform="rotate(${turn} ${x + w / 2} ${y + h / 2})"/>`;
const half = (x: number, y: number, r: number, ink: Ink, turn = 0): string =>
  `<path d="M${x - r} ${y}a${r} ${r} 0 0 1 ${2 * r} 0z" fill="${INK[ink]}" transform="rotate(${turn} ${x} ${y})"/>`;
const stripes = (x: number, y: number, w: number, h: number, ink: Ink, count: number): string =>
  Array.from({ length: count }, (_, i) => rect(x, y + (i * h) / count, w, h / count / 2, ink)).join('');
/** Halftone screen: dots shrink along the vertical axis, as in a printed gradient. */
const halftone = (x: number, y: number, w: number, h: number, ink: Ink, step = 34): string => {
  let dots = '';
  for (let row = 0; row * step <= h; row++)
    for (let col = 0; col * step <= w; col++)
      dots += circle(x + col * step + (row % 2 ? step / 2 : 0), y + row * step, Math.max(1.5, (step / 1.7) * (1 - (row * step) / h)), ink);
  return dots;
};

/** Cover artwork drawn as overlapping printing inks, so samples need no third-party pictures. */
const COVERS: string[] = [
  rect(0, 0, 1600, 1000, 'paper') +
    circle(1060, 470, 380, 'red') +
    rect(180, 180, 760, 640, 'yellow') +
    circle(560, 560, 330, 'blue') +
    halftone(980, 90, 560, 420, 'dark'),
  rect(0, 0, 1600, 1000, 'yellow') + half(520, 620, 420, 'red') + half(1080, 620, 420, 'blue', 180) + stripes(0, 720, 1600, 280, 'dark', 7),
  rect(0, 0, 1600, 1000, 'mint') +
    rect(260, 150, 420, 420, 'blue') +
    rect(560, 330, 520, 520, 'yellow') +
    circle(1140, 380, 270, 'red') +
    halftone(90, 640, 500, 330, 'dark', 40),
  rect(0, 0, 1600, 1000, 'paper') +
    circle(800, 500, 430, 'yellow') +
    circle(800, 500, 300, 'red') +
    rect(800, 0, 800, 1000, 'blue') +
    halftone(120, 60, 560, 380, 'blue'),
  rect(0, 0, 1600, 1000, 'red') +
    rect(200, 260, 1200, 110, 'yellow') +
    rect(200, 440, 860, 110, 'yellow') +
    rect(200, 620, 1040, 110, 'yellow') +
    circle(1180, 560, 300, 'blue'),
  rect(0, 0, 1600, 1000, 'paper') +
    rect(150, 640, 230, 360, 'blue') +
    rect(430, 460, 230, 540, 'red') +
    rect(710, 290, 230, 710, 'yellow') +
    rect(990, 110, 230, 890, 'blue') +
    circle(1240, 330, 260, 'red') +
    halftone(80, 60, 520, 340, 'dark'),
  rect(0, 0, 1600, 1000, 'mint') +
    circle(420, 420, 300, 'yellow') +
    circle(780, 580, 300, 'blue') +
    circle(1140, 420, 300, 'red') +
    stripes(0, 830, 1600, 170, 'dark', 5),
];
/** Pictures drawn already; mixing the inks takes about a second each, and a new site uses the same ones twice. */
const drawn = new Map<number, Promise<Buffer>>();
function draw(index: number): Promise<Buffer> {
  const number = index % COVERS.length;
  let image = drawn.get(number);
  if (!image) {
    const art = COVERS[number]
      .replace(/<(circle|rect|path) /g, '<$1 style="mix-blend-mode:multiply" ')
      .replace('<rect style="mix-blend-mode:multiply" ', '<rect ');
    image = sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">${art}</svg>`))
      .webp({ quality: 90 })
      .toBuffer();
    drawn.set(number, image);
    image.catch(() => drawn.delete(number));
  }
  return image;
}
/** Starts drawing several pictures at once, so that adding them one after another does not wait for each. */
export const drawCovers = (indexes: number[]): void => {
  for (const index of indexes) void draw(index).catch(() => undefined);
};
/** Artwork by its number, as a file of the library. */
export async function cover(index: number, author: number): Promise<number> {
  const image = await draw(index);
  return (
    await storeFile(`okladka-${index + 1}.webp`, image, author, {
      alt: 'Abstrakcyjna kompozycja z nakładających się kolorowych kształtów',
      title: `Okładka ${index + 1}`,
    })
  ).id;
}

/** Fills a new site with posts, pages, menus and widgets that also explain the system. */
export async function addSamples(author: number): Promise<void> {
  const [post, media] = [await highest('posts'), await highest('media')];
  drawCovers(COVERS.map((_, index) => index));
  await makeSamples(author);
  // Written down, so that they can be cleared away with one button when the site has its own content.
  await setOption('samples', {
    posts: await newer('posts', post),
    media: await newer('media', media),
    terms: (await all("SELECT id FROM {terms} WHERE taxonomy = 'category' OR taxonomy = 'tag'")).map((row) => row.id),
  });
}
interface Samples {
  posts: number[];
  media: number[];
  terms: number[];
}
const highest = async (table: 'posts' | 'media'): Promise<number> => Number((await get(`SELECT MAX(id) AS id FROM {${table}}`))?.id ?? 0);
const newer = async (table: 'posts' | 'media', id: number): Promise<number[]> =>
  (await all(`SELECT id FROM {${table}} WHERE id > ?`, id)).map((row) => row.id);
/** Samples nobody has touched. An entry somebody has changed is theirs by now. */
export async function untouched(): Promise<Post[]> {
  const { posts = [] } = option<Partial<Samples>>('samples', {});
  return (await Promise.all(posts.map((id) => findPost(id)))).filter(
    (post): post is Post => !!post && post.version === 1 && post.status !== 'trash',
  );
}
/** Clears the samples away: entries go to the trash, and pictures and categories only when nothing uses them any more. */
export async function clearSamples(): Promise<number[]> {
  const { media = [], terms: known = [] } = option<Partial<Samples>>('samples', {});
  const gone = (await untouched()).map((post) => post.id);
  for (const id of gone) await trashPost(id);
  const uses = await mediaUses();
  for (const id of media)
    if (![...(uses.get(id) ?? [])].some((use) => !gone.includes(Number(/(\d+)$/.exec(use.url ?? '')?.[1])))) await trashMedia(id);
  for (const id of known)
    if (
      !(await get(
        "SELECT 1 AS found FROM {term_links} l JOIN {posts} p ON p.id = l.post_id WHERE l.term_id = ? AND p.status != 'trash' LIMIT 1",
        id,
      ))
    )
      await deleteTerm(id);
  await setOption('samples', {});
  return gone;
}
async function makeSamples(author: number): Promise<void> {
  const words = wordsIn(mainLanguage());
  const term = ([name, description]: [string, string]): Promise<number> => saveTerm({ taxonomy: 'category', name, description });
  const categories = { guide: await term(words.guide), craft: await term(words.craft), growth: await term(words.growth) };
  for (const [index, entry] of words.entries.entries()) {
    await savePost(
      {
        type: 'post',
        status: 'publish',
        title: entry.title,
        content: entry.content,
        excerpt: entry.excerpt,
        featured_id: await cover(index, author),
        published_at: new Date(Date.now() - (index * 52 + 1) * 36e5).toISOString(),
        terms: { category: [categories[entry.category]], tag: await termIds('tag', entry.tags) },
      },
      undefined,
      author,
    );
  }
  const contact = await savePost(
    {
      type: 'page',
      status: 'publish',
      title: words.contact[0],
      comments_open: 0,
      content: `<p>${words.contact[1]}</p><p>[formularz id="kontakt"]</p>`,
    },
    undefined,
    author,
  );
  const [write, guide] = [`/${contact.slug}/`, `/${option('category_base')}/${slugify(words.guide[0])}/`];
  const picture = async (index: number): Promise<string> =>
    `<img src="${mediaUrl(await findMedia(await cover(index, author)), 'large')}" alt="${words.picture}">`;
  const column = ([title, text]: [string, string]): string =>
    `<div class="block-column"><h2 class="size-lg">${title}</h2><p class="ink-muted">${text}</p></div>`;
  const question = ([title, text]: [string, string]): string =>
    `<details class="block-details"><summary>${title}</summary><div class="block-details-body"><p>${text}</p></div></details>`;
  const [hero, note, ask, read] = words.hero;
  const [people, story, points] = words.people;
  const about = await savePost(
    {
      type: 'page',
      status: 'publish',
      title: words.about,
      comments_open: 0,
      template: 'landing',
      content: `<div class="block-media is-right is-wide">${await picture(3)}<div><h1 class="size-xl">${hero}</h1><p class="size-lg ink-muted">${note}</p><div class="block-buttons"><a class="block-button" href="${write}">${ask}</a><a class="block-button is-outline" href="${guide}">${read}</a></div></div></div>
<section class="block-group is-full bg-band pad-l"><div class="block-columns">${words.columns.map(column).join('')}</div></section>
<div class="block-media is-wide">${await picture(5)}<div><h2>${people}</h2><p>${story}</p><ul>${points.map((point) => `<li><p>${point}</p></li>`).join('')}</ul></div></div>
<h2>${words.asked}</h2>${words.questions.map(question).join('')}
<section class="block-cover is-full bg-dark align-center pad-l"><div class="block-cover-inner"><h2 class="size-xl">${words.last[0]}</h2><p class="size-lg ink-muted">${words.last[1]}</p><div class="block-buttons align-center"><a class="block-button" href="${write}">${words.last[2]}</a></div></div></section>`,
    },
    undefined,
    author,
  );

  const item = { ref: null, url: '', label: '', blank: false, depth: 0 };
  const main = await saveMenu(words.menus[0], [
    { ...item, kind: 'term', ref: categories.guide },
    { ...item, kind: 'term', ref: categories.craft },
    { ...item, kind: 'term', ref: categories.growth },
    { ...item, kind: 'post', ref: about.id },
  ]);
  const footer = await saveMenu(words.menus[1], [
    { ...item, kind: 'post', ref: about.id },
    { ...item, kind: 'post', ref: contact.id },
    { ...item, kind: 'url', url: '/feed', label: words.feed },
  ]);
  await setOption('tagline', words.tagline);
  await setOption('menu_locations', { primary: main, footer });
  await setOption('widgets', {
    sidebar: [
      { type: 'search', settings: { title: words.search } },
      { type: 'recent', settings: { title: words.recent, count: 5 } },
      { type: 'terms', settings: { title: words.tags, taxonomy: 'tag' } },
    ],
    footer: [
      { type: 'terms', settings: { title: words.categories, taxonomy: 'category' } },
      { type: 'recent', settings: { title: words.recent, count: 4 } },
    ],
  });
  await setOption('theme_one', { cta: { url: write, label: words.contact[0], target: '' } });
}
