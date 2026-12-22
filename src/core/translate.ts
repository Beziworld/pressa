import { withoutNotes } from './util.ts';
import { translate } from './ai.ts';
import { entryFields } from './entry-fields.ts';
import { mainLanguage, siteLanguages, SOURCE } from './i18n.ts';
import { meta, postTerms, savePost, translationOf, type Post } from './posts.ts';
import { Collector } from './segments.ts';
import type { Text as InterfaceText } from './strings.ts';
import { contentType } from './types.ts';
import type { User } from './users.ts';

const working = new Set<string>();
/** Makes the version of an entry in another language as a draft, so a person always reads it before the visitors do. */
export async function translateEntry(post: Post, code: string, user: User): Promise<{ post: Post; kept: number }> {
  const from = post.language || mainLanguage();
  if (!siteLanguages().includes(code) || code === from) throw new Error('Tego języka nie ma w ustawieniach witryny.');
  // The caller may hold an older copy that does not know about a version made a moment ago.
  if (await translationOf(post.id, code)) throw new Error('Ta treść ma już wersję w tym języku.');
  // A second click must not pay for the same work again.
  const claim = `${post.translation ?? post.id}:${code}`;
  if (working.has(claim)) throw new Error('To tłumaczenie właśnie powstaje.');
  working.add(claim);
  try { return await makeVersion(post, from, code, user); } finally { working.delete(claim); }
}
async function makeVersion(post: Post, from: string, code: string, user: User): Promise<{ post: Post; kept: number }> {
  const list = new Collector();
  const title = list.plain(post.title);
  const content = list.html(withoutNotes(post.content));
  const excerpt = list.plain(post.excerpt);
  const values = Object.fromEntries(Object.entries(await meta(post.id)).filter(([name]) => !name.startsWith('_')));
  const fields = list.fields(await entryFields(post.type, post.id, post.template ?? ''), values);
  const { texts, kept } = await translate(list.texts, from, code, user, post.title);
  // The main category belongs to the language of the original.
  delete values.seo_primary;
  const names = contentType(post.type)?.taxonomies ?? [];
  const terms = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await Promise.all((await postTerms(post.id, name)).map((term) => translationOf(term, code, 'terms')))).filter((term) => !!term).map((term) => term.id)] as const)));
  const saved = await savePost({
    type: post.type, status: 'draft', language: code, translates: post.id, title: title(texts), content: content(texts), excerpt: excerpt(texts), meta: fields(texts), terms, author_id: user.id, published_at: null,
    featured_id: post.featured_id, template: post.template, comments_open: post.comments_open, position: post.position, password: post.password, parent_id: (await translationOf(post.parent_id, code))?.id ?? null,
  }, undefined, user.id);
  return { post: saved, kept };
}

/** Proposes translations of interface texts; nothing is saved until somebody accepts them. */
export async function proposeTexts(items: InterfaceText[], code: string, user: User, subject: string): Promise<Record<string, string>> {
  const proposals: Record<string, string> = {};
  // The owner writes in the main language of the site, and the interface is written in Polish.
  for (const [from, list] of [[mainLanguage(), items.filter((item) => item.area === 'own' || item.area === 'slug')], [SOURCE, items.filter((item) => item.area !== 'own' && item.area !== 'slug')]] as const) {
    if (!list.length || from === code) continue;
    const collector = new Collector();
    const puts = list.map((item) => (/<[a-z]/i.test(item.source) ? collector.html(item.source) : collector.plain(item.source)));
    const { texts } = await translate(collector.texts, from, code, user, subject);
    list.forEach((item, index) => { const value = puts[index](texts); if (value !== item.source) proposals[item.source] = value; });
  }
  return proposals;
}
