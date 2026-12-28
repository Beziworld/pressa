import { translate } from './ai.ts';
import { mainLanguage, siteLanguages, SOURCE } from './i18n.ts';
import { pairOf, saveVersion } from './language-versions.ts';
import { translationOf, type Post } from './posts.ts';
import { Collector } from './segments.ts';
import type { Text as InterfaceText } from './strings.ts';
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
  try {
    return await makeVersion(post, from, code, user);
  } finally {
    working.delete(claim);
  }
}
async function makeVersion(post: Post, from: string, code: string, user: User): Promise<{ post: Post; kept: number }> {
  const { segments } = await pairOf(post, code);
  const { texts, kept } = await translate(
    segments.map(({ source, html }) => ({ source, html })),
    from,
    code,
    user,
    post.title,
  );
  const { post: saved } = await saveVersion(post, code, new Map(segments.map((segment, index) => [segment.source, texts[index]])), user);
  return { post: saved, kept };
}
/** Translations of the sentences that have none yet. Nothing is saved until somebody accepts them. */
export async function proposeSegments(source: Post, code: string, user: User): Promise<Map<string, string>> {
  const missing = (await pairOf(source, code)).segments.filter((segment) => segment.state === 'new');
  const { texts } = await translate(
    missing.map(({ source: text, html }) => ({ source: text, html })),
    source.language || mainLanguage(),
    code,
    user,
    source.title,
  );
  return new Map(missing.map((segment, index) => [segment.source, texts[index]] as const).filter(([text, value]) => text !== value));
}

/** Proposes translations of interface texts; nothing is saved until somebody accepts them. */
export async function proposeTexts(items: InterfaceText[], code: string, user: User, subject: string): Promise<Record<string, string>> {
  const proposals: Record<string, string> = {};
  // The owner writes in the main language of the site, and the interface is written in Polish.
  for (const [from, list] of [
    [mainLanguage(), items.filter((item) => item.area === 'own' || item.area === 'slug')],
    [SOURCE, items.filter((item) => item.area !== 'own' && item.area !== 'slug')],
  ] as const) {
    if (!list.length || from === code) continue;
    const collector = new Collector();
    const puts = list.map((item) => (/<[a-z]/i.test(item.source) ? collector.html(item.source) : collector.plain(item.source)));
    const { texts } = await translate(collector.texts, from, code, user, subject);
    list.forEach((item, index) => {
      const value = puts[index](texts);
      if (value !== item.source) proposals[item.source] = value;
    });
  }
  return proposals;
}
