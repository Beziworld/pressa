import { DOC_ROLES, membersOf, visitorsOf } from '@/core/doc-access';
import { t } from '@/core/i18n';
import { formatDate, type Post } from '@/core/posts';
import { can, findUser, listUsers, type User } from '@/core/users';
import { createInvited, invite } from '@/core/invites';
import { slugify } from '@/core/util';
import { randomBytes } from 'node:crypto';

const when = (value: string | null): string => (value ? formatDate(value, { dateStyle: 'medium', timeStyle: 'short' }) : '');
/** People with access to an entry in the form that the window for sharing draws. */
export async function peopleItems(post: Post) {
  const author = await findUser(post.author_id);
  return {
    owner: author?.name ?? '',
    members: (await membersOf(post)).map((person) => ({
      id: person.id,
      name: person.name,
      role: person.role,
      asked: person.state === 'asked',
      note: person.note,
      seen: when(person.seen_at),
    })),
    visitors: (await visitorsOf(post)).map((person) => ({ name: person.name, seen: when(person.seen_at) })),
  };
}
export const roleNames = (): Record<string, string> =>
  Object.fromEntries(Object.entries(DOC_ROLES).map(([role, label]) => [role, t(label)]));
/** Finds an account by its number, login, name or e-mail. An unknown e-mail gets an account that can open only what it was given. */
export async function personFor(by: User, text: string, id = 0): Promise<User> {
  const known = id ? await findUser(id) : undefined;
  if (known && !known.no_account) return known;
  const wanted = text.trim().toLowerCase();
  if (!wanted) throw new Error('Wpisz osobę albo jej adres e-mail.');
  const people = (await listUsers()).filter((person) => !person.no_account);
  const found = people.filter((person) => [person.email, person.login].some((item) => item.toLowerCase() === wanted));
  const named = found.length ? found : people.filter((person) => person.name.toLowerCase() === wanted);
  if (named.length === 1) return named[0];
  if (named.length) throw new Error('Kilka osób tak się nazywa. Wpisz adres e-mail.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(wanted)) throw new Error('Nie ma takiej osoby. Wpisz adres e-mail, a założymy jej konto.');
  if (!can(by, 'manage_users')) throw new Error('Ta osoba nie ma konta. Poproś administratora o jego założenie.');
  return invited(wanted);
}
async function invited(email: string): Promise<User> {
  const name = email.split('@')[0];
  const login = `${slugify(name).slice(0, 40) || 'gosc'}-${randomBytes(3).toString('hex')}`;
  const id = await createInvited({ login, email, name, role: 'subscriber' });
  await invite(id, 'Ktoś udostępnia Ci dokument na stronie {site}, więc założyliśmy Ci konto.').catch((error) =>
    console.error('[mail]', error.message),
  );
  return (await findUser(id))!;
}
