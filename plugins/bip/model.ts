import { all, count, get } from '@/core/db';
import { t } from '@/core/i18n';
import { meta, permalink, type Post } from '@/core/posts';
import { findUser } from '@/core/users';
import { escapeHtml } from '@/core/util';

/** Bulletin of public information of a Polish institution: what the act of 6 September 2001 and the regulation of 18 January 2007 ask for. */
export const TYPE = 'bip';
export const HOME = 'https://www.gov.pl/web/bip';
/** Who put an entry in the bulletin and when it really became public; written once by the site and never by hand. */
export const FIRST = '_bip_first';
/** Address of the page with the menu of subjects. */
export const FRONT = 'bip-menu';
export interface First {
  at: string;
  by: string;
}
export interface Change {
  post: number;
  title: string;
  what: 'made' | 'changed' | 'gone' | 'back';
  parts: string[];
  by: string;
  why: string;
}
export const WHAT: Record<Change['what'], () => string> = {
  made: () => t('Udostępniono'),
  changed: () => t('Zmieniono'),
  gone: () => t('Wycofano'),
  back: () => t('Udostępniono ponownie'),
};

export const isArchived = (values: Record<string, any>): boolean => !!values.bip_archive;
/** What an entry lacks to be complete. */
export function gaps(values: Record<string, any>): string[] {
  return [
    ...(values.bip_maker ? [] : [t('kto wytworzył informację')]),
    ...(values.bip_made ? [] : [t('data wytworzenia')]),
    ...(values.bip_limited && !(values.bip_limit_scope && values.bip_limit_law && values.bip_limit_who)
      ? [t('zakres, podstawa i autor wyłączenia jawności')]
      : []),
  ];
}
export const entries = (): Promise<Post[]> =>
  all<Post>(`SELECT * FROM {posts} WHERE type = ? AND status = 'publish' ORDER BY position, title`, TYPE);
/** Subjects of the bulletin as a tree; archived entries have a list of their own. */
export async function treeHtml(current = 0): Promise<string> {
  const list = await entries();
  const shown = (await Promise.all(list.map(async (post) => ({ post, old: isArchived(await meta(post.id)) }))))
    .filter(({ post, old }) => !old && post.slug !== FRONT)
    .map(({ post }) => post);
  const ids = new Set(shown.map((post) => post.id));
  const under = async (parent: number | null, depth: number): Promise<string> => {
    const rows = depth > 8 ? [] : shown.filter((post) => (post.parent_id && ids.has(post.parent_id) ? post.parent_id : null) === parent);
    return rows.length
      ? `<ul>${(await Promise.all(rows.map(async (post) => `<li><a href="${escapeHtml(await permalink(post))}"${post.id === current ? ' aria-current="page"' : ''}>${escapeHtml(post.title)}</a>${await under(post.id, depth + 1)}</li>`))).join('')}</ul>`
      : '';
  };
  return under(null, 0);
}
export const nameOf = async (id: number | null): Promise<string> => (await findUser(id))?.name ?? '';
export const total = (): Promise<number> => count("SELECT COUNT(*) FROM {posts} WHERE type = ? AND status = 'publish'", TYPE);
export const lastChange = async (): Promise<string | null> =>
  (await get("SELECT MAX(updated_at) AS at FROM {posts} WHERE type = ? AND status = 'publish'", TYPE))?.at ?? null;

/** Subjects most institutions need, with what belongs to each of them. Texts in brackets are for the editor to replace. */
export const START: { slug: string; title: string; text: string }[] = [
  {
    slug: 'menu',
    title: 'Biuletyn Informacji Publicznej',
    text: '<div class="block-dynamic" data-block="bip-menu" data-attrs="{}"></div>',
  },
  {
    slug: 'instrukcja',
    title: 'Instrukcja korzystania z BIP',
    text: '<p>Informacje znajdziesz w menu przedmiotowym albo w wyszukiwarce. Pod każdą informacją jest metryczka: kto ją wytworzył, kto i kiedy ją udostępnił oraz co się w niej zmieniło. Każdą stronę możesz wydrukować i skopiować.</p>',
  },
  { slug: 'redakcja', title: 'Redakcja BIP', text: '<div class="block-dynamic" data-block="bip-office" data-attrs="{}"></div>' },
  { slug: 'podmiot', title: 'Dane podstawowe', text: '<p>[Status prawny, forma prawna, przedmiot działalności i kompetencje.]</p>' },
  { slug: 'organy', title: 'Organy i osoby', text: '<p>[Organizacja, organy, osoby sprawujące funkcje i ich kompetencje.]</p>' },
  { slug: 'majatek', title: 'Majątek', text: '<p>[Majątek, którym dysponuje podmiot, dochody, straty i dług publiczny.]</p>' },
  {
    slug: 'dzialalnosc',
    title: 'Zasady działania',
    text: '<p>[Tryb działania, sposób przyjmowania i załatwiania spraw, stan spraw i kolejność ich załatwiania.]</p>',
  },
  {
    slug: 'rejestry',
    title: 'Rejestry, ewidencje i archiwa',
    text: '<p>[Jakie rejestry i archiwa prowadzi podmiot oraz jak uzyskać z nich dane.]</p>',
  },
  {
    slug: 'dokumenty',
    title: 'Dokumenty urzędowe i kontrole',
    text: '<p>[Treść aktów i rozstrzygnięć, wystąpienia, stanowiska oraz dokumentacja kontroli.]</p>',
  },
  {
    slug: 'nieudostepnione',
    title: 'Informacje nieudostępnione w BIP',
    text: '<p>Informacja publiczna, której tu nie ma, jest udostępniana na wniosek. [Napisz, jak go złożyć i na jaki adres.]</p><div class="block-dynamic" data-block="bip-request" data-attrs="{}"></div>',
  },
  { slug: 'rejestr-zmian', title: 'Rejestr zmian', text: '<div class="block-dynamic" data-block="bip-changes" data-attrs="{}"></div>' },
];
