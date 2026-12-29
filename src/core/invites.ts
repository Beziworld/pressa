import { randomBytes } from 'node:crypto';
import { count, get, insert, json, now, run } from './db.ts';
import { mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { option } from './options.ts';
import { knownOf, passwordFault } from './passwords.ts';
import { siteUrl } from './render.ts';
import { createReset, digest, findUser, hashPassword, saveUser, type User } from './users.ts';
import { escapeHtml } from './util.ts';

/** How long an invitation waits for the person. */
export const INVITE_DAYS = 7;
const SIGNUP_HOURS = 48;

/** A password nobody knows, for an account whose owner sets one from a link. */
export const secretPassword = (): string => `${randomBytes(24).toString('base64url')}aA1!`;

/** The address at which an invited person sets the password. Each call replaces the previous one. */
export async function inviteLink(user: User): Promise<string> {
  if (user.disabled) throw new Error('To konto jest wyłączone.');
  if (!user.invited_at) throw new Error('Ta osoba ma już hasło. Może je zmienić na ekranie logowania.');
  const reset = await createReset(user.id, INVITE_DAYS * 24);
  await run('UPDATE {users} SET invited_at = ? WHERE id = ?', now(), user.id);
  return siteUrl(`/admin/reset?token=${reset!.token}`);
}
/** Sends an invitation to an account that has no password of its own yet. */
export async function invite(id: number, why?: string): Promise<void> {
  const user = await findUser(id);
  if (!user) throw new Error('Nie ma już tego konta.');
  const link = await inviteLink(user);
  const code = user.language || mainLanguage();
  const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values, code));
  await sendMail({
    to: user.email,
    private: true,
    direct: true,
    subject: t('Zaproszenie na stronę {site}', { site: option('site_title') }, code),
    html: `<p>${say('Cześć, {name}', { name: user.name })}.</p><p>${say(why ?? 'Masz konto na stronie {site}.', { site: option('site_title') })} ${say('Twój login: {login}', { login: user.login })}</p><p>${say('Ustaw hasło w ciągu {days} dni:', { days: INVITE_DAYS })}</p><p><a href="${link}">${link}</a></p>`,
  });
}
/** Creates an account without a password; its owner sets one from the invitation. */
export async function createInvited(data: Omit<Parameters<typeof saveUser>[0], 'password'>): Promise<number> {
  const id = await saveUser({ ...data, password: secretPassword() });
  await run('UPDATE {users} SET invited_at = ? WHERE id = ?', now(), id);
  return id;
}

interface Signup {
  login: string;
  email: string;
  name: string;
  hash: string;
}
const SIGNUPS = "plugin = 'core' AND kind = 'signup'";
/**
 * Keeps a registration until the address is confirmed. No account exists before that, and somebody
 * who already has one gets a letter, so the form does not reveal whose addresses are known.
 */
export async function askToConfirm(input: { login: string; email: string; name: string; password: string }, role: string): Promise<void> {
  const [login, email, name] = [input.login.trim(), input.email.trim(), input.name.trim()];
  if (!/^[\w.@-]{3,60}$/.test(login)) throw new Error('Login: od 3 do 60 znaków, litery bez polskich znaków, cyfry, kropka, myślnik.');
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email)) throw new Error('Podaj poprawny adres e-mail.');
  const problem = await passwordFault(input.password, knownOf({ login, email, name }), role);
  if (problem) throw new Error(problem);
  // Told about every such login, so the answer does not say whether the address belongs to somebody.
  if (login.includes('@') && login.toLowerCase() !== email.toLowerCase()) throw new Error('Taki login jest już zajęty.');
  const site = option('site_title');
  const owner = await get('SELECT id FROM {users} WHERE LOWER(email) = ?', email.toLowerCase());
  if (!owner && (await get('SELECT id FROM {users} WHERE login = ?', login))) throw new Error('Taki login jest już zajęty.');
  // The same work either way, so that the time of the answer says nothing.
  const data: Signup | null = owner ? null : { login, email, name, hash: '' };
  const hash = await hashPassword(input.password);
  if (data) data.hash = hash;
  const token = `${digest(email.toLowerCase()).slice(0, 16)}-${randomBytes(32).toString('base64url')}`;
  const recent = await count(
    `SELECT COUNT(*) FROM {plugin_records} WHERE ${SIGNUPS} AND ref LIKE ? AND created_at > ?`,
    `${token.slice(0, 16)}:%`,
    new Date(Date.now() - 36e5).toISOString(),
  );
  // Somebody else's mailbox must not be filled through the form.
  if (recent >= 3) return;
  await insert('plugin_records', { plugin: 'core', kind: 'signup', ref: refOf(token), data: JSON.stringify(data), created_at: now() });
  const link = siteUrl(owner ? '/admin/reset' : `/admin/register?confirm=${token}`);
  const text = owner
    ? t('Ktoś próbował założyć konto z tym adresem, a Ty już je masz. Gdy nie pamiętasz hasła, ustaw nowe:')
    : t('Aby założyć konto, potwierdź swój adres w ciągu {hours} godzin:', { hours: SIGNUP_HOURS });
  await sendMail({
    to: email,
    private: true,
    direct: true,
    subject: owner ? t('Masz już konto: {site}', { site }) : t('Potwierdź adres: {site}', { site }),
    html: `<p>${escapeHtml(text)}</p><p><a href="${link}">${link}</a></p><p>${escapeHtml(t('Jeśli to nie Ty, zignoruj tę wiadomość.'))}</p>`,
  }).catch((error) => {
    console.error('[mail]', error.message);
    throw new Error('Nie udało się wysłać wiadomości z potwierdzeniem. Spróbuj później albo napisz do właściciela witryny.');
  });
}
const refOf = (token: string): string => `${token.slice(0, 16)}:${digest(token)}`;
const since = (): string => new Date(Date.now() - SIGNUP_HOURS * 36e5).toISOString();
/** The registration behind a link, if it still waits. */
export async function signupOf(token: string): Promise<Signup | null> {
  const row = await get(`SELECT data FROM {plugin_records} WHERE ${SIGNUPS} AND ref = ? AND created_at > ?`, refOf(token), since());
  return row ? json<Signup | null>(row.data, null) : null;
}
/** Turns a confirmed registration into an account. The link works once. */
export async function confirmSignup(token: string, role: string): Promise<number> {
  const signup = await signupOf(token);
  if (!signup || !(await run(`DELETE FROM {plugin_records} WHERE ${SIGNUPS} AND ref = ?`, refOf(token))).changes)
    throw new Error('Odnośnik wygasł. Załóż konto jeszcze raz.');
  const { hash, ...person } = signup;
  const id = await saveUser({ ...person, role, password: secretPassword() });
  await run('UPDATE {users} SET password = ? WHERE id = ?', hash, id);
  return id;
}
export const pruneSignups = async (): Promise<number> =>
  (await run(`DELETE FROM {plugin_records} WHERE ${SIGNUPS} AND created_at <= ?`, since())).changes;
