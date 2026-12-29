import { allows, canDelete, canEdit } from './access.ts';
import { demandChecklist } from './checklist.ts';
import { cleanRules } from './closed.ts';
import { copyPost } from './copies.ts';
import { now } from './db.ts';
import { readFields } from './fields.ts';
import { mainLanguage, siteLanguages, t } from './i18n.ts';
import {
  deletePost,
  findPost,
  meta,
  postTerms,
  restorePost,
  savePost,
  trashPost,
  type Post,
  type PostInput,
  type Status,
} from './posts.ts';
import { addJob, handleJob, MORE } from './queue.ts';
import { offerUndo, type Step } from './undo.ts';
import { knownFields } from './views.ts';
import { activeTheme } from './themes.ts';
import { valueAt } from './type-fields.ts';
import { contentType, isPublicType } from './types.ts';
import { findUser, type User } from './users.ts';

/** One operation on many entries. Every one of them goes through the same save as in the editor, with the rights of the person. */
export interface Change {
  type: string;
  what:
    | 'publish'
    | 'draft'
    | 'pending'
    | 'private'
    | 'trash'
    | 'restore'
    | 'delete'
    | 'author'
    | 'term-add'
    | 'term-remove'
    | 'field'
    | 'language'
    | 'template'
    | 'date'
    | 'access'
    | 'copy'
    | 'copy-languages';
  /** Taxonomy or path of a field. */ name?: string;
  value?: unknown;
}
/** More than this goes to the background, so the browser does not wait. */
export const AT_ONCE = 100;
export const LABELS = (): Record<string, string> => ({
  publish: t('Opublikowano'),
  draft: t('Zmieniono w szkic'),
  pending: t('Przekazano do przeglądu'),
  private: t('Zmieniono na prywatne'),
  trash: t('Przeniesiono do kosza'),
  restore: t('Przywrócono'),
  delete: t('Usunięto na stałe'),
  author: t('Zmieniono autora'),
  'term-add': t('Dodano kategorię lub tag'),
  'term-remove': t('Usunięto kategorię lub tag'),
  field: t('Zmieniono pole'),
  language: t('Zmieniono język'),
  template: t('Zmieniono szablon'),
  date: t('Zmieniono datę'),
  access: t('Zmieniono dostęp'),
  copy: t('Skopiowano'),
  'copy-languages': t('Skopiowano ze wszystkimi językami'),
});

/** Changes one entry and tells how to go back; null when there was nothing to do. */
async function one(user: User, post: Post, change: Change): Promise<Step | Step[] | null> {
  const { what, name = '', value } = change;
  if (what === 'delete') {
    if (post.status !== 'trash' || !canDelete(user, post)) return null;
    await deletePost(post.id);
    return null;
  }
  if (what === 'restore') {
    if (post.status !== 'trash') return null;
    await restorePost(post.id);
    return { what: 'untrash', id: post.id };
  }
  if (post.status === 'trash') return null;
  if (what === 'trash') {
    if (!canDelete(user, post)) throw new Error('Nie masz prawa usuwać tych treści.');
    await trashPost(post.id);
    return { what: 'trash', id: post.id };
  }
  if (what === 'copy' || what === 'copy-languages')
    return (await copyPost(post, user, what === 'copy-languages')).map((copy) => ({ what: 'made', id: copy.id, version: copy.version }));
  let input: PostInput;
  let before: PostInput;
  if (what === 'author') {
    if (!allows(user, 'others', post.type)) throw new Error('Nie masz prawa zmieniać autora.');
    if (post.author_id === Number(value)) return null;
    [input, before] = [{ author_id: Number(value) }, { author_id: post.author_id }];
  } else if (what === 'language') {
    if (!siteLanguages().includes(String(value))) throw new Error('Tego języka nie ma w ustawieniach witryny.');
    if ((post.language || mainLanguage()) === value) return null;
    [input, before] = [{ language: String(value) }, { language: post.language }];
  } else if (what === 'template') {
    const template = String(value ?? '');
    if (!contentType(post.type)?.supports.includes('template')) throw new Error('Ten typ treści nie ma szablonów.');
    if (template && !Object.hasOwn(activeTheme().pageTemplates ?? {}, template)) throw new Error('Motyw nie ma tego szablonu.');
    if ((post.template ?? '') === template) return null;
    [input, before] = [{ template }, { template: post.template ?? '' }];
  } else if (what === 'date') {
    const at = String(value ?? '');
    if (Number.isNaN(Date.parse(at))) throw new Error('Podaj poprawną datę.');
    if (post.published_at === at) return null;
    if (['publish', 'future', 'private'].includes(post.status) && !allows(user, 'publish', post.type))
      throw new Error('Nie masz prawa publikować.');
    // A page people read must not vanish, and a planned one must not come out by a slip of the calendar.
    if (post.status === 'publish' && at > now()) throw new Error('Opublikowana treść nie może mieć daty w przyszłości.');
    if (post.status === 'future' && at <= now()) throw new Error('Podaj datę w przyszłości.');
    [input, before] = [{ published_at: at }, { published_at: post.published_at }];
  } else if (what === 'access') {
    if (!isPublicType(post.type)) throw new Error('Tej treści nie widać na stronie, więc nie ma czego ograniczać.');
    const closed = cleanRules(value);
    if (post.closed === closed) return null;
    [input, before] = [{ closed }, { closed: post.closed }];
  } else if (what === 'term-add' || what === 'term-remove') {
    const now = (await postTerms(post.id, name)).map((term) => term.id);
    const next = what === 'term-add' ? [...new Set([...now, Number(value)])] : now.filter((id) => id !== Number(value));
    if (next.length === now.length) return null;
    [input, before] = [{ terms: { [name]: next } }, { terms: { [name]: now } }];
  } else if (what === 'field') {
    const known = (await knownFields(post.type)).find((item) => item.path === name);
    if (!known) throw new Error('Nie ma takiego pola.');
    const [first, ...rest] = name.split('.');
    const values = await meta(post.id);
    const next = readFields([known.field], { [known.field.name]: value })[known.field.name];
    if (JSON.stringify(valueAt(values, name) ?? null) === JSON.stringify(next ?? null)) return null;
    const put = (at: any, steps: string[]): any => (steps.length ? { ...at, [steps[0]]: put(at?.[steps[0]], steps.slice(1)) } : next);
    [input, before] = [{ meta: { [first]: put(values[first], rest) } }, { meta: { [first]: values[first] ?? null } }];
  } else {
    if (post.status === what) return null;
    if (what === 'publish') {
      if (!allows(user, 'publish', post.type)) throw new Error('Nie masz prawa publikować.');
      await demandChecklist(post.type, post, 'publish').catch((error) => {
        throw new Error(`${post.title || t('(bez tytułu)')}: ${error.message}`);
      });
    }
    [input, before] = [{ status: what as Status }, { status: post.status, published_at: post.published_at }];
  }
  const saved = await savePost(input, post.id, user.id);
  return { what: 'post', id: post.id, version: saved.version, before };
}
export interface Done {
  count: number;
  steps: Step[];
  wrong: string[];
  /** Groups of language versions already copied, so ticking two versions does not copy both twice. */ groups?: number[];
}
export async function changeMany(
  user: User,
  ids: number[],
  change: Change,
  until = Infinity,
  from: Done & { at: number } = { count: 0, steps: [], wrong: [], at: 0 },
): Promise<Done & { at: number }> {
  for (; from.at < ids.length && Date.now() < until; from.at++) {
    const post = await findPost(ids[from.at]);
    if (!post || post.type !== change.type || !canEdit(user, post)) continue;
    if (change.what === 'copy-languages' && post.translation && from.groups?.includes(post.translation)) continue;
    try {
      const step = await one(user, post, change);
      if (step) from.steps.push(...[step].flat());
      if (change.what === 'copy-languages' && post.translation) (from.groups ??= []).push(post.translation);
      if (step || change.what === 'delete') from.count++;
    } catch (error) {
      if ('code' in (error as object)) throw error;
      if (from.wrong.length < 20) from.wrong.push((error as Error).message);
    }
  }
  return from;
}
export const startMany = (user: User, ids: number[], change: Change): Promise<number> =>
  addJob('bulk', `${LABELS()[change.what]}: ${ids.length}`, { ids, change, user: user.id }, { user: user.id });
export function watchBulk(): void {
  handleJob('bulk', async ({ data, state, until, report }) => {
    const user = await findUser(data.user);
    if (!user) return t('Konto, które to zleciło, już nie istnieje.');
    const result = await changeMany(user, data.ids, data.change, until, state.done ?? { count: 0, steps: [], wrong: [], at: 0 });
    await report(result.at, data.ids.length);
    if (result.at < data.ids.length) {
      state.done = result;
      return MORE;
    }
    await offerUndo(user.id, `${LABELS()[data.change.what]}: ${result.count}`, result.steps);
    return `${LABELS()[data.change.what]}: ${result.count}.${result.wrong.length ? ` ${t('Pominięte:')} ${result.wrong[0]}` : ''}`;
  });
}
