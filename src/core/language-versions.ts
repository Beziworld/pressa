import { canEdit } from './access.ts';
import { all, get, json, type Row } from './db.ts';
import { entryFields } from './entry-fields.ts';
import { isLanguage, mainLanguage, siteLanguages } from './i18n.ts';
import { field, findPost, meta, postTerms, savePost, setMeta, translationOf, translations, type Post } from './posts.ts';
import { Collector, hasWords, isFaithful, type Text } from './segments.ts';
import { contentType } from './types.ts';
import type { User } from './users.ts';

/**
 * Language versions of an entry in step with their original. Each version remembers which state
 * of the original it was made from, so a later change of the original can be shown sentence by
 * sentence, and what has already been translated is never asked for again.
 */
export const ORIGIN = '_origin';
interface Origin {
  id: number;
  version: number;
}
interface State {
  title: string;
  content: string;
  excerpt: string;
  meta: Record<string, any>;
}
const stateOf = async (post: Post): Promise<State> => ({
  title: post.title,
  content: post.content,
  excerpt: post.excerpt,
  meta: await meta(post.id),
});

export const markCurrent = (post: Pick<Post, 'id'>, source: Pick<Post, 'id' | 'version'>): Promise<void> =>
  setMeta(post.id, ORIGIN, { id: source.id, version: source.version });
/** The version others are translated from: the one it was made from, or the one in the main language. */
export async function sourceOf(post: Post): Promise<{ source: Post; version: number | null } | null> {
  const origin = await field<Origin | null>(ORIGIN, post.id, null);
  if (origin?.id && origin.id !== post.id) {
    const source = await findPost(origin.id);
    if (source && source.translation === post.translation && source.status !== 'trash') return { source, version: origin.version };
  }
  const source = (await translations(post)).find((other) => other.id !== post.id && (other.language || mainLanguage()) === mainLanguage());
  return source && source.status !== 'trash' ? { source, version: null } : null;
}
/** The original as it was at a version, or as close after it as the history reaches. */
async function stateAt(source: Post, version: number): Promise<State | null> {
  if (source.version <= version) return stateOf(source);
  const row = await get<Row>(
    'SELECT title, content, excerpt, meta FROM {revisions} WHERE post_id = ? AND version >= ? ORDER BY version, id LIMIT 1',
    source.id,
    version,
  );
  return row ? { title: row.title, content: row.content, excerpt: row.excerpt, meta: json(row.meta, {}) } : null;
}

type Build = (translated: string[]) => { title: string; content: string; excerpt: string; meta: Record<string, any> };
/** Texts of an entry in the order in which they are read, and the way to put an entry together from their translations. */
async function textsOf(state: State, post: Post): Promise<{ texts: Text[]; build: Build }> {
  const list = new Collector();
  const [title, content, excerpt] = [list.plain(state.title), list.html(state.content), list.plain(state.excerpt)];
  const values = Object.fromEntries(Object.entries(state.meta).filter(([name]) => !name.startsWith('_')));
  const fields = list.fields(await entryFields(post.type, post.id, post.template ?? ''), values);
  return {
    texts: list.texts,
    build: (translated) => ({
      title: title(translated),
      content: content(translated),
      excerpt: excerpt(translated),
      meta: fields(translated),
    }),
  };
}

export interface Segment {
  source: string;
  html: boolean;
  target: string;
  /** `new`: nobody has translated it yet; `same`: the translation repeats the original. */ state: 'done' | 'new' | 'same';
}
export interface Pair {
  source: Post;
  target: Post | null;
  segments: Segment[];
  /** Whether the original has changed since the translation was made. */ stale: boolean;
  /** The translation has been rebuilt by hand, so its sentences cannot be told apart by themselves. */ loose: boolean;
}
/** Sentences of the original next to their translations. */
export async function pairOf(source: Post, code: string): Promise<Pair> {
  const target = await translationOf(source.id, code);
  const now = await textsOf(await stateOf(source), source);
  if (!target)
    return {
      source,
      target: null,
      stale: false,
      loose: false,
      segments: now.texts.map((text) => ({ source: text.source, html: text.html, target: '', state: 'new' })),
    };
  const origin = await field<Origin | null>(ORIGIN, target.id, null);
  const old = origin?.id === source.id ? await stateAt(source, origin.version) : null;
  const before = old ? (await textsOf(old, source)).texts : now.texts;
  const mine = (await textsOf(await stateOf(target), target)).texts;
  const memory = new Map<string, string>();
  const loose = before.length !== mine.length;
  if (!loose)
    before.forEach((text, index) => {
      if (isFaithful(text, mine[index].source)) memory.set(text.source, mine[index].source);
    });
  const segments = now.texts.map((text): Segment => {
    const found = memory.get(text.source);
    return {
      source: text.source,
      html: text.html,
      target: found ?? '',
      state: found === undefined ? 'new' : found === text.source ? 'same' : 'done',
    };
  });
  const known = new Set(before.map((text) => text.source));
  return {
    source,
    target,
    segments,
    loose,
    stale: !!old && (now.texts.length !== before.length || now.texts.some((text) => !known.has(text.source))),
  };
}
/** Whether an entry waits for a change its original has already had. */
export async function isStale(post: Post): Promise<boolean> {
  const from = await sourceOf(post);
  if (!from || from.version === null || from.source.version <= from.version) return false;
  return (await pairOf(from.source, post.language || mainLanguage())).stale;
}

export interface Saved {
  post: Post;
  /** Sentences left in the original, because their translation was missing or had lost a mark. */ kept: number;
}
/**
 * Makes or updates a language version from translated sentences, given by their originals. The
 * layout, pictures and numbers come from the original. A new version is always a draft.
 */
export async function saveVersion(source: Post, code: string, translated: ReadonlyMap<string, string>, user: User): Promise<Saved> {
  if (!isLanguage(code) || !siteLanguages().includes(code) || code === (source.language || mainLanguage()))
    throw new Error('Tego języka nie ma w ustawieniach witryny.');
  const state = await stateOf(source);
  const { texts, build } = await textsOf(state, source);
  let kept = 0;
  const result = texts.map((text) => {
    const value = translated.get(text.source);
    if (value !== undefined && isFaithful(text, value)) return value;
    kept++;
    return text.source;
  });
  const { title, content, excerpt, meta: values } = build(result);
  const target = await translationOf(source.id, code);
  // The main category belongs to the language of the original.
  delete values.seo_primary;
  if (target) {
    const own = await meta(target.id);
    // What was written for this language alone stays: its phrase for search engines and fields without texts.
    const changed = Object.fromEntries(
      Object.entries(values).filter(([name, value]) => hasText(value) && !(name === 'seo_focus' && own.seo_focus)),
    );
    const post = await savePost({ title, content, excerpt, meta: changed }, target.id, user.id);
    await markCurrent(post, source);
    return { post, kept };
  }
  const names = contentType(source.type)?.taxonomies ?? [];
  const terms = Object.fromEntries(
    await Promise.all(
      names.map(
        async (name) =>
          [
            name,
            (await Promise.all((await postTerms(source.id, name)).map((term) => translationOf(term, code, 'terms'))))
              .filter((term) => !!term)
              .map((term) => term.id),
          ] as const,
      ),
    ),
  );
  const post = await savePost(
    {
      type: source.type,
      status: 'draft',
      language: code,
      translates: source.id,
      title,
      content,
      excerpt,
      meta: values,
      terms,
      author_id: user.id,
      published_at: null,
      featured_id: source.featured_id,
      template: source.template,
      comments_open: source.comments_open,
      position: source.position,
      password: source.password,
      closed: source.closed,
      parent_id: (await translationOf(source.parent_id, code))?.id ?? null,
    },
    undefined,
    user.id,
  );
  await markCurrent(post, source);
  return { post, kept };
}
export interface Column {
  code: string;
  /** Version of the translation the person has seen, null when there was none. */
  against: number | null;
  /** One text for each sentence of the original, in their order. */
  texts: string[];
}
/** Saves several languages of one entry at once and gives the codes of those that have changed. */
export async function saveVersions(source: Post, columns: Column[], user: User): Promise<string[]> {
  const ready = await Promise.all(
    columns.map(async ({ code, against, texts }) => {
      const pair = await pairOf(source, code);
      const lines = texts.map((text) => text.replace(/\r\n/g, '\n').trim());
      return { code, against, pair, lines, changed: pair.segments.some((segment, index) => (lines[index] ?? '') !== segment.target) };
    }),
  );
  const changed = ready.filter((column) => column.changed);
  // Everything is checked before the first language is written, so a refusal leaves nothing half done.
  for (const { against, pair } of changed) {
    if ((pair.target?.version ?? null) !== against)
      throw new Error('Ktoś zmienił to tłumaczenie w tym czasie. Skopiuj swoje zdania i odśwież stronę.');
    if (pair.target && !canEdit(user, pair.target)) throw new Error('Nie masz uprawnień do tej operacji.');
    if (pair.loose) throw new Error('Tłumaczenie ma inny układ niż oryginał. Popraw je w edytorze.');
  }
  for (const { code, pair, lines } of changed)
    await saveVersion(
      source,
      code,
      new Map(pair.segments.flatMap((segment, index) => (lines[index] ? [[segment.source, lines[index]] as const] : []))),
      user,
    );
  return changed.map((column) => column.code);
}
const hasText = (value: unknown): boolean =>
  typeof value === 'string' ? hasWords(value) : !!value && typeof value === 'object' && Object.values(value).some(hasText);

export type Mark = 'missing' | 'draft' | 'stale' | 'ready';
export interface VersionRow {
  post: Post;
  marks: Record<string, { state: Mark; id: number | null }>;
}
/** Entries in the main language with the state of each of their versions. */
export async function versionTable(posts: Post[]): Promise<VersionRow[]> {
  const codes = siteLanguages().slice(1);
  const groups = [...new Set(posts.map((post) => post.translation).filter((group): group is number => !!group))];
  const others = groups.length
    ? await all<Post>(`SELECT * FROM {posts} WHERE translation IN (${groups.map(() => '?').join(', ')}) AND status != 'trash'`, ...groups)
    : [];
  return Promise.all(
    posts.map(async (post) => ({
      post,
      marks: Object.fromEntries(
        await Promise.all(
          codes.map(async (code) => {
            const version = post.translation
              ? others.find((other) => other.id !== post.id && other.translation === post.translation && other.language === code)
              : undefined;
            const state: Mark = !version
              ? 'missing'
              : (await isStale(version))
                ? 'stale'
                : version.status === 'publish'
                  ? 'ready'
                  : 'draft';
            return [code, { state, id: version?.id ?? null }] as const;
          }),
        ),
      ),
    })),
  );
}
