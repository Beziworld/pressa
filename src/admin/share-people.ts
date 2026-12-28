import { DOC_ROLES, membersOf, visitorsOf } from '@/core/doc-access';
import { t } from '@/core/i18n';
import { formatDate, type Post } from '@/core/posts';
import { createReset, can, findUser, listUsers, saveUser, type User } from '@/core/users';
import { mainLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { siteUrl } from '@/core/render';
import { option } from '@/core/options';
import { escapeHtml, slugify } from '@/core/util';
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
  if (known) return known;
  const wanted = text.trim().toLowerCase();
  if (!wanted) throw new Error('Wpisz osobę albo jej adres e-mail.');
  const people = await listUsers();
  const found = people.filter((person) => [person.email, person.login].some((item) => item.toLowerCase() === wanted));
  const named = found.length ? found : people.filter((person) => person.name.toLowerCase() === wanted);
  if (named.length === 1) return named[0];
  if (named.length) throw new Error('Kilka osób tak się nazywa. Wpisz adres e-mail.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(wanted)) throw new Error('Nie ma takiej osoby. Wpisz adres e-mail, a założymy jej konto.');
  if (!can(by, 'manage_users')) throw new Error('Ta osoba nie ma konta. Poproś administratora o jego założenie.');
  return invite(wanted);
}
async function invite(email: string): Promise<User> {
  const name = email.split('@')[0];
  const login = `${slugify(name).slice(0, 40) || 'gosc'}-${randomBytes(3).toString('hex')}`;
  const person = (await findUser(
    await saveUser({ login, email, name, role: 'subscriber', password: randomBytes(24).toString('base64url') }),
  ))!;
  const reset = await createReset(login);
  const code = mainLanguage();
  const [now, later] = [siteUrl(`/admin/reset?token=${reset!.token}`), siteUrl('/admin/reset')];
  await sendMail({
    to: email,
    private: true,
    subject: t('Konto na stronie {site}', { site: option('site_title') }, code),
    html: `<p>${escapeHtml(t('Ktoś udostępnia Ci dokument, więc założyliśmy Ci konto. Ustaw hasło w ciągu godziny:', {}, code))}</p><p><a href="${now}">${now}</a></p><p>${escapeHtml(t('Później poproś o nowy link tutaj, podając swój e-mail:', {}, code))} <a href="${later}">${later}</a></p>`,
  }).catch((error) => console.error('[mail]', error.message));
  return person;
}
