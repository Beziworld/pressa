import sharp from 'sharp';
import { all, get } from './db.ts';
import { mediaUses } from './media-uses.ts';
import { findMedia, mediaUrl, storeFile, trashMedia } from './media.ts';
import { saveMenu } from './menus.ts';
import { option, setOption } from './options.ts';
import { deleteTerm, findPost, savePost, saveTerm, termIds, trashPost, type Post } from './posts.ts';

const INK = { blue: '#3f78ff', red: '#ff7396', yellow: '#ffd43d', dark: '#22305c', paper: '#eef2fb', mint: '#b4ecdc' };
type Ink = keyof typeof INK;
const circle = (x: number, y: number, r: number, ink: Ink): string => `<circle cx="${x}" cy="${y}" r="${r}" fill="${INK[ink]}"/>`;
const rect = (x: number, y: number, w: number, h: number, ink: Ink, turn = 0): string => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${INK[ink]}" transform="rotate(${turn} ${x + w / 2} ${y + h / 2})"/>`;
const half = (x: number, y: number, r: number, ink: Ink, turn = 0): string => `<path d="M${x - r} ${y}a${r} ${r} 0 0 1 ${2 * r} 0z" fill="${INK[ink]}" transform="rotate(${turn} ${x} ${y})"/>`;
const stripes = (x: number, y: number, w: number, h: number, ink: Ink, count: number): string => Array.from({ length: count }, (_, i) => rect(x, y + (i * h) / count, w, h / count / 2, ink)).join('');
/** Halftone screen: dots shrink along the vertical axis, as in a printed gradient. */
const halftone = (x: number, y: number, w: number, h: number, ink: Ink, step = 34): string => {
  let dots = '';
  for (let row = 0; row * step <= h; row++) for (let col = 0; col * step <= w; col++) dots += circle(x + col * step + (row % 2 ? step / 2 : 0), y + row * step, Math.max(1.5, (step / 1.7) * (1 - (row * step) / h)), ink);
  return dots;
};

/** Cover artwork drawn as overlapping printing inks, so samples need no third-party pictures. */
const COVERS: string[] = [
  rect(0, 0, 1600, 1000, 'paper') + circle(1060, 470, 380, 'red') + rect(180, 180, 760, 640, 'yellow') + circle(560, 560, 330, 'blue') + halftone(980, 90, 560, 420, 'dark'),
  rect(0, 0, 1600, 1000, 'yellow') + half(520, 620, 420, 'red') + half(1080, 620, 420, 'blue', 180) + stripes(0, 720, 1600, 280, 'dark', 7),
  rect(0, 0, 1600, 1000, 'mint') + rect(260, 150, 420, 420, 'blue') + rect(560, 330, 520, 520, 'yellow') + circle(1140, 380, 270, 'red') + halftone(90, 640, 500, 330, 'dark', 40),
  rect(0, 0, 1600, 1000, 'paper') + circle(800, 500, 430, 'yellow') + circle(800, 500, 300, 'red') + rect(800, 0, 800, 1000, 'blue') + halftone(120, 60, 560, 380, 'blue'),
  rect(0, 0, 1600, 1000, 'red') + rect(200, 260, 1200, 110, 'yellow') + rect(200, 440, 860, 110, 'yellow') + rect(200, 620, 1040, 110, 'yellow') + circle(1180, 560, 300, 'blue'),
  rect(0, 0, 1600, 1000, 'paper') + rect(150, 640, 230, 360, 'blue') + rect(430, 460, 230, 540, 'red') + rect(710, 290, 230, 710, 'yellow') + rect(990, 110, 230, 890, 'blue') + circle(1240, 330, 260, 'red') + halftone(80, 60, 520, 340, 'dark'),
  rect(0, 0, 1600, 1000, 'mint') + circle(420, 420, 300, 'yellow') + circle(780, 580, 300, 'blue') + circle(1140, 420, 300, 'red') + stripes(0, 830, 1600, 170, 'dark', 5),
];
/** Pictures drawn already; mixing the inks takes about a second each, and a new site uses the same ones twice. */
const drawn = new Map<number, Promise<Buffer>>();
function draw(index: number): Promise<Buffer> {
  const number = index % COVERS.length;
  let image = drawn.get(number);
  if (!image) {
    const art = COVERS[number].replace(/<(circle|rect|path) /g, '<$1 style="mix-blend-mode:multiply" ').replace('<rect style="mix-blend-mode:multiply" ', '<rect ');
    image = sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">${art}</svg>`)).webp({ quality: 90 }).toBuffer();
    drawn.set(number, image);
    image.catch(() => drawn.delete(number));
  }
  return image;
}
/** Starts drawing several pictures at once, so that adding them one after another does not wait for each. */
export const drawCovers = (indexes: number[]): void => { for (const index of indexes) void draw(index).catch(() => undefined); };
/** Artwork by its number, as a file of the library. */
export async function cover(index: number, author: number): Promise<number> {
  const image = await draw(index);
  return (await storeFile(`okladka-${index + 1}.webp`, image, author, { alt: 'Abstrakcyjna kompozycja z nakładających się kolorowych kształtów', title: `Okładka ${index + 1}` })).id;
}

interface Sample { title: string; category: 'guide' | 'craft' | 'growth'; tags: string[]; excerpt: string; content: string }
const ENTRIES: Sample[] = [
  {
    title: 'Pierwszy dzień z nową witryną', category: 'guide', tags: ['start', 'ustawienia'], excerpt: 'Nazwa, wygląd, strony i menu. Kolejność, w której najszybciej dojdziesz od pustej instalacji do gotowej strony.',
    content: '<p>Witryna już działa, a to jest przykładowy wpis. Możesz go zmienić albo usunąć. Zanim to zrobisz, przeczytaj, w jakiej kolejności najwygodniej ją urządzić.</p><h2>Zacznij od ustawień</h2><p>W <strong>Ustawieniach ogólnych</strong> uzupełnij nazwę, opis i adres e-mail. Nazwa trafia do nagłówka, kart przeglądarki i kanału RSS, a na podany adres przychodzą powiadomienia.</p><h2>Wybierz wygląd</h2><p>Sekcja <strong>Dostosuj</strong> pokazuje stronę obok opcji. Zmiany kolorów, krojów i układu widzisz od razu, a odwiedzający dopiero po zapisaniu.</p><blockquote><p>Podgląd jest prywatny. Możesz spokojnie próbować, także z motywem, który nie jest jeszcze włączony.</p></blockquote><h2>Dodaj strony i menu</h2><ol><li>Utwórz strony, na przykład „O nas” i „Kontakt”.</li><li>Ułóż je w menu i przypisz do miejsca w motywie.</li><li>W ustawieniach czytania zdecyduj, co ma być stroną główną.</li></ol><h2>Sprawdź pocztę</h2><p>Bez poprawnie ustawionej poczty nie dotrą powiadomienia z formularzy ani odzyskiwanie hasła. We wtyczce <strong>SMTP</strong> wpisz dane skrzynki i wyślij wiadomość próbną.</p>',
  },
  {
    title: 'Motywy i wtyczki bez tajemnic', category: 'guide', tags: ['motywy', 'wtyczki'], excerpt: 'Motyw odpowiada za wygląd, wtyczka za funkcje. Dzięki temu rozdziałowi zmiana wyglądu nie kasuje możliwości strony.',
    content: '<p>Motyw odpowiada za wygląd, a wtyczka za funkcje. Trzymaj się tego podziału, a zmiana motywu nie zabierze stronie formularzy ani przekierowań.</p><h2>Z czego składa się motyw</h2><p>Motyw to katalog z opisem, stylem i szablonami. System szuka najdokładniejszego szablonu dla danego adresu, a gdy go nie ma, bierze ogólniejszy:</p><table><thead><tr><th>Adres</th><th>Kolejność szablonów</th></tr></thead><tbody><tr><td>Wpis</td><td>single-post, single, singular, index</td></tr><tr><td>Strona</td><td>page-o-nas, page, singular, index</td></tr><tr><td>Kategoria</td><td>category, archive, index</td></tr></tbody></table><h2>Co potrafi wtyczka</h2><p>Wtyczka reaguje na zdarzenia i zmienia wartości, zanim trafią na stronę. Może też dodać własny ekran w panelu, widget, shortcode, typ treści albo zadanie cykliczne.</p><pre><code>api.addFilter(\'content\', (html) =&gt; html + stopka);</code></pre><p>Błąd we wtyczce nie wyłącza witryny. Trafia do dziennika serwera, a reszta działa dalej.</p>',
  },
  {
    title: 'Własne typy treści i pola', category: 'guide', tags: ['pola', 'treść'], excerpt: 'Oferta, realizacje, zespół? Dodaj własny typ treści i opisz go polami, bez pisania kodu.',
    content: '<p>Nie wszystko jest wpisem albo stroną. Realizacja ma klienta, rok i galerię, a szkolenie termin i cenę. Takie informacje lepiej trzymać w osobnych polach niż w środku tekstu.</p><h2>Dodaj typ treści</h2><p>W sekcji <strong>Typy treści</strong> podaj nazwę i adres, na przykład „Realizacje” pod <code>/realizacje/</code>. W menu panelu pojawi się nowa pozycja, a na stronie lista z własnym adresem.</p><h2>Opisz go polami</h2><ul><li>teksty, liczby, daty i kolory</li><li>obrazy, galerie i pliki</li><li>powiązania z innymi treściami</li><li>pola powtarzalne i układy sekcji</li></ul><p>Grupa pól pokazuje się tylko tam, gdzie wskażesz: przy wybranym typie, szablonie albo na jednej stronie.</p>',
  },
  {
    title: 'Plan publikacji, który sam się pilnuje', category: 'craft', tags: ['redakcja', 'treść'], excerpt: 'Ustaw datę w przyszłości i zajmij się czymś innym. Wpis opublikuje się sam, a wersje robocze zostaną w historii.',
    content: '<p>Regularność łatwiej utrzymać, gdy teksty powstają wcześniej niż termin. Napisz kilka na zapas i rozłóż je w kalendarzu.</p><h2>Planowanie</h2><p>Ustaw datę publikacji w przyszłości i wybierz <strong>Opublikuj</strong>. Wpis dostanie status „Zaplanowany” i pojawi się na stronie o wskazanej porze, w strefie czasowej witryny.</p><h2>Wersje</h2><p>Każdy zapis dokłada wersję do historii. Gdy poprawka okaże się gorsza od oryginału, przywrócisz poprzednią jednym przyciskiem, a bieżąca też zostanie zachowana.</p><h2>Role</h2><p>Współpracownik pisze i przekazuje tekst do przeglądu, autor publikuje własne wpisy, a redaktor zarządza całością.</p>',
  },
  {
    title: 'Teksty, które da się przeczytać do końca', category: 'craft', tags: ['redakcja'], excerpt: 'Krótkie akapity, śródtytuły, które coś mówią, i jedno zdanie na jedną myśl. Lista kontrolna przed publikacją.',
    content: '<p>Czytelnik najpierw przegląda tekst, a dopiero potem czyta. Ułatw mu to, a zostanie na dłużej.</p><h2>Przed publikacją sprawdź</h2><ol><li>Czy tytuł mówi, czego można się dowiedzieć?</li><li>Czy śródtytuły czytane osobno streszczają tekst?</li><li>Czy akapit ma jedną myśl?</li><li>Czy zajawka zachęca, zamiast powtarzać tytuł?</li></ol><h2>Obrazy</h2><p>Dodaj opis alternatywny. Usłyszą go osoby korzystające z czytników ekranu, a wyszukiwarki lepiej zrozumieją ilustrację.</p><blockquote><p>Jeśli zdanie da się skreślić bez straty, skreśl je.</p></blockquote>',
  },
  {
    title: 'Obrazy, które nie spowalniają strony', category: 'growth', tags: ['wydajność', 'media'], excerpt: 'Wgrywasz jeden plik, a system przygotowuje mniejsze wersje i podaje przeglądarce tę właściwą.',
    content: '<p>Zdjęcie z telefonu waży kilka megabajtów. Na liście wpisów wystarczy ułamek tego rozmiaru.</p><h2>Rozmiary</h2><p>Z wgranego pliku powstają mniejsze wersje w formacie WebP. Przeglądarka dostaje ich listę i wybiera pasującą do ekranu. Szerokości ustawisz w <strong>Ustawieniach mediów</strong>.</p><h2>Ładowanie</h2><p>Obrazy poniżej pierwszego ekranu ładują się dopiero wtedy, gdy czytelnik do nich dojdzie. Główny obraz wpisu ma pierwszeństwo.</p>',
  },
  {
    title: 'Widoczność w wyszukiwarkach od podstaw', category: 'growth', tags: ['seo', 'ustawienia'], excerpt: 'Tytuł, opis, adres i mapa witryny. Cztery rzeczy, które warto ustawić, zanim zaczniesz myśleć o reszcie.',
    content: '<p>Zacznij od podstaw. Większość z nich działa od razu, a resztę ustawisz raz.</p><h2>Tytuł i opis</h2><p>Przy każdej treści możesz podać osobny tytuł i opis dla wyszukiwarek. Gdy ich nie wpiszesz, zostaną użyte tytuł i zajawka.</p><h2>Adresy</h2><p>Krótki adres łatwiej zapamiętać i przesłać. Gdy go zmienisz, stary będzie prowadził do nowego.</p><h2>Mapa witryny</h2><p>Plik <code>/sitemap.xml</code> aktualizuje się sam. Zgłoś go w narzędziach dla webmasterów, a nowe treści szybciej trafią do wyników.</p>',
  },
];

/** Fills a new site with posts, pages, menus and widgets that also explain the system. */
export async function addSamples(author: number): Promise<void> {
  const [post, media] = [await highest('posts'), await highest('media')];
  drawCovers(COVERS.map((_, index) => index));
  await makeSamples(author);
  // Written down, so that they can be cleared away with one button when the site has its own content.
  await setOption('samples', { posts: await newer('posts', post), media: await newer('media', media), terms: (await all("SELECT id FROM {terms} WHERE taxonomy = 'category' OR taxonomy = 'tag'")).map((row) => row.id) });
}
interface Samples { posts: number[]; media: number[]; terms: number[] }
const highest = async (table: 'posts' | 'media'): Promise<number> => Number((await get(`SELECT MAX(id) AS id FROM {${table}}`))?.id ?? 0);
const newer = async (table: 'posts' | 'media', id: number): Promise<number[]> => (await all(`SELECT id FROM {${table}} WHERE id > ?`, id)).map((row) => row.id);
/** Samples nobody has touched. An entry somebody has changed is theirs by now. */
export async function untouched(): Promise<Post[]> { const { posts = [] } = option<Partial<Samples>>('samples', {}); return (await Promise.all(posts.map((id) => findPost(id)))).filter((post): post is Post => !!post && post.version === 1 && post.status !== 'trash'); }
/** Clears the samples away: entries go to the trash, and pictures and categories only when nothing uses them any more. */
export async function clearSamples(): Promise<number[]> {
  const { media = [], terms: known = [] } = option<Partial<Samples>>('samples', {});
  const gone = (await untouched()).map((post) => post.id);
  for (const id of gone) await trashPost(id);
  const uses = await mediaUses();
  for (const id of media) if (![...(uses.get(id) ?? [])].some((use) => !gone.includes(Number(/(\d+)$/.exec(use.url ?? '')?.[1])))) await trashMedia(id);
  for (const id of known) if (!(await get("SELECT 1 AS found FROM {term_links} l JOIN {posts} p ON p.id = l.post_id WHERE l.term_id = ? AND p.status != 'trash' LIMIT 1", id))) await deleteTerm(id);
  await setOption('samples', {});
  return gone;
}
async function makeSamples(author: number): Promise<void> {
  const categories = {
    guide: await saveTerm({ taxonomy: 'category', name: 'Poradnik', description: 'Pierwsze kroki z nową witryną, od ustawień po własne pola.' }),
    craft: await saveTerm({ taxonomy: 'category', name: 'Redakcja', description: 'Jak planować, pisać i poprawiać teksty.' }),
    growth: await saveTerm({ taxonomy: 'category', name: 'Rozwój', description: 'Szybkość, widoczność i dalsza praca nad stroną.' }),
  };
  for (const [index, entry] of ENTRIES.entries()) {
    await savePost({ type: 'post', status: 'publish', title: entry.title, content: entry.content, excerpt: entry.excerpt, featured_id: await cover(index, author), published_at: new Date(Date.now() - (index * 52 + 1) * 36e5).toISOString(), terms: { category: [categories[entry.category]], tag: await termIds('tag', entry.tags) } }, undefined, author);
  }
  const contact = await savePost({ type: 'page', status: 'publish', title: 'Kontakt', comments_open: 0, content: '<p>Napisz, czego potrzebujesz. Odpowiadamy w dni robocze.</p><p>[formularz id="kontakt"]</p>' }, undefined, author);
  const picture = async (index: number): Promise<string> => `<img src="${mediaUrl(await findMedia(await cover(index, author)), 'large')}" alt="Kompozycja z kolorowych kształtów">`;
  const column = (title: string, text: string): string => `<div class="block-column"><h2 class="size-lg">${title}</h2><p class="ink-muted">${text}</p></div>`;
  const question = (title: string, text: string): string => `<details class="block-details"><summary>${title}</summary><div class="block-details-body"><p>${text}</p></div></details>`;
  const about = await savePost({
    type: 'page', status: 'publish', title: 'O nas', comments_open: 0, template: 'landing',
    content: `<div class="block-media is-right is-wide">${await picture(3)}<div><h1 class="size-xl">Opowiedz tu, co robisz i dla kogo</h1><p class="size-lg ink-muted">Ta strona składa się z bloków. Każdy możesz zmienić, przeciągnąć albo usunąć.</p><div class="block-buttons"><a class="block-button" href="/kontakt/">Napisz do nas</a><a class="block-button is-outline" href="/kategoria/poradnik/">Zobacz poradnik</a></div></div></div>
<section class="block-group is-full bg-band pad-l"><div class="block-columns">${column('Co dostaje klient', 'Nazwij rezultat, a nie proces. „Gotowa strona w cztery tygodnie” mówi więcej niż lista technologii.')}${column('Dlaczego warto zaufać', 'Podaj konkret: realizację, liczbę klientów albo lata pracy w branży.')}${column('Jak zacząć', 'Opisz pierwszy krok i powiedz, kiedy odpowiesz.')}</div></section>
<div class="block-media is-wide">${await picture(5)}<div><h2>Pokaż ludzi albo miejsce</h2><p>Zdjęcie zespołu lub pracowni działa lepiej niż obraz z banku zdjęć. Obok wystarczą dwa akapity o tym, jak pracujecie.</p><ul><li><p>jedna historia zamiast całej kroniki</p></li><li><p>nazwiska i role</p></li><li><p>zdjęcie zrobione na miejscu</p></li></ul></div></div>
<h2>Częste pytania</h2>${question('Jak dodać kolejny blok?', 'Wybierz plus w lewym górnym rogu edytora albo wpisz ukośnik w pustym akapicie.')}${question('Skąd wziąć gotowe sekcje?', 'W bibliotece bloków jest zakładka „Wzory”. Wstaw sekcję i podmień treść.')}
<section class="block-cover is-full bg-dark align-center pad-l"><div class="block-cover-inner"><h2 class="size-xl">Masz pytanie?</h2><p class="size-lg ink-muted">Zakończ stronę jednym jasnym krokiem.</p><div class="block-buttons align-center"><a class="block-button" href="/kontakt/">Przejdź do kontaktu</a></div></div></section>`,
  }, undefined, author);

  const item = { ref: null, url: '', label: '', blank: false, depth: 0 };
  const main = await saveMenu('Menu główne', [{ ...item, kind: 'term', ref: categories.guide }, { ...item, kind: 'term', ref: categories.craft }, { ...item, kind: 'term', ref: categories.growth }, { ...item, kind: 'post', ref: about.id }]);
  const footer = await saveMenu('Menu w stopce', [{ ...item, kind: 'post', ref: about.id }, { ...item, kind: 'post', ref: contact.id }, { ...item, kind: 'url', url: '/feed', label: 'Kanał RSS' }]);
  await setOption('tagline', 'Strona, którą prowadzisz po swojemu');
  await setOption('menu_locations', { primary: main, footer });
  await setOption('widgets', {
    sidebar: [{ type: 'search', settings: { title: 'Szukaj' } }, { type: 'recent', settings: { title: 'Najnowsze', count: 5 } }, { type: 'terms', settings: { title: 'Tagi', taxonomy: 'tag' } }],
    footer: [{ type: 'terms', settings: { title: 'Kategorie', taxonomy: 'category' } }, { type: 'recent', settings: { title: 'Najnowsze', count: 4 } }],
  });
  await setOption('theme_one', { cta: { url: '/kontakt/', label: 'Kontakt', target: '' } });
}
