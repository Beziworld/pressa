import { randomBytes } from 'node:crypto';
import { doAction } from './hooks.ts';
import { insert, now, transaction, update } from './db.ts';
import { invite, secretPassword } from './invites.ts';
import { NOWHERE } from './nowhere.ts';
import { findUser, freeSlug, saveUser, type User } from './users.ts';

/**
 * People who sign texts but cannot sign in: a guest writer, a columnist, somebody who has died.
 * They stand among accounts, so everything that shows an author shows them as well. Such a row
 * is switched off, has no password and no role, and its address is one no letter can reach, so
 * every way in is closed even for code that does not know about them.
 */
export interface PenPerson {
  name: string;
  bio?: string;
  job?: string;
  links?: string;
  avatar_id?: number | null;
}

export async function savePenPerson(data: PenPerson, id?: number): Promise<number> {
  const name = data.name.trim().slice(0, 190);
  if (!name) throw new Error('Podaj imię i nazwisko albo pseudonim.');
  const before = id ? await findUser(id) : undefined;
  if (id && !before?.no_account) throw new Error('Ta osoba ma konto.');
  const values = {
    name,
    bio: (data.bio ?? '').slice(0, 2000),
    job: (data.job ?? '').trim().slice(0, 190),
    links: (data.links ?? '').trim().slice(0, 2000),
    avatar_id: data.avatar_id ?? null,
  };
  if (before) {
    await update('users', before.id, values);
    await doAction('user.updated', (await findUser(before.id))!, before);
    return before.id;
  }
  const mark = randomBytes(8).toString('hex');
  const made = await insert('users', {
    ...values,
    login: `no-account-${mark}`,
    email: `${mark}${NOWHERE}`,
    slug: await freeSlug(name),
    password: '',
    role: '',
    language: '',
    disabled: 1,
    no_account: 1,
    created_at: now(),
  });
  await doAction('user.created', (await findUser(made))!);
  return made;
}

/** Gives a real account to somebody who only signed texts. The texts, the page and the picture stay theirs. */
export async function giveAccount(id: number, { login, email, role }: { login: string; email: string; role: string }): Promise<User> {
  const person = await findUser(id);
  if (!person?.no_account) throw new Error('Ta osoba ma już konto.');
  await transaction(async () => {
    await update('users', id, { no_account: 0 });
    // The login, the address and the role go through the same checks as in a new account.
    const { name, bio, avatar_id } = person;
    await saveUser({ name, bio, avatar_id, login, email, role, password: secretPassword() }, id);
    await update('users', id, { disabled: 0, invited_at: now() });
  });
  return (await findUser(id))!;
}
/** Sends the invitation; false when the letter could not leave. */
export const inviteQuietly = (id: number): Promise<boolean> =>
  invite(id).then(
    () => true,
    (error) => {
      console.error('[mail]', error.message);
      return false;
    },
  );
