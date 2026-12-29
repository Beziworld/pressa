import { t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import { terms } from '@/core/posts';
import { taxonomies } from '@/core/types';
import { listUsers } from '@/core/users';

type Choice = [value: string, label: string];
const known = new WeakMap<object, Map<string, Promise<Choice[]>>>();

const termChoices = async (taxonomy?: string): Promise<Choice[]> =>
  (
    await Promise.all(
      taxonomies()
        .filter((item) => !taxonomy || item.name === taxonomy)
        .map(async (item) =>
          (await terms(item.name)).map((term): Choice => [String(term.id), taxonomy ? term.name : `${item.singular}: ${term.name}`]),
        ),
    )
  ).flat();

/**
 * Values offered by a field of the panel.
 *
 * A screen may hold the same list many times, once in every row and in every template of a row, so
 * lists from the database are read once for a request.
 *
 * @param request Object that lives as long as the request.
 */
export function fieldChoices(request: object, field: Field): Choice[] | Promise<Choice[]> {
  if (field.type !== 'term' && field.type !== 'user') return Object.entries(field.options ?? {}).map(([key, label]) => [key, t(label)]);
  const lists = known.get(request) ?? new Map<string, Promise<Choice[]>>();
  known.set(request, lists);
  const key = field.type === 'user' ? 'user' : `term:${field.taxonomy ?? ''}`;
  const list =
    lists.get(key) ??
    (field.type === 'user'
      ? listUsers().then((users) => users.map((user): Choice => [String(user.id), user.name]))
      : termChoices(field.taxonomy));
  lists.set(key, list);
  return list;
}
