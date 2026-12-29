import { all, get, insert, now, run, update } from './db.ts';
import { decrypt, option, setOption } from './options.ts';
import { roles } from './roles.ts';
import { can, findUser, saveUser, type User } from './users.ts';
import { randomBytes } from 'node:crypto';

/**
 * Accounts kept by a company. People sign in with the system of their firm, over OpenID Connect
 * or SAML, and the firm decides who has an account here. Only an address in the domains named by
 * the administrator is trusted, because some systems let their users write any address they like.
 */
export type ProviderKind = 'google' | 'microsoft' | 'oidc' | 'saml';
export interface Provider {
  id: string;
  label: string;
  kind: ProviderKind;
  on: boolean;
  /** Address of the system: the issuer of OpenID Connect, or the sign-in page of SAML. */
  issuer: string;
  tenant: string;
  client: string;
  /** Encrypted. */ secret: string;
  /** SAML: name of the system and its certificate. */
  idp: string;
  cert: string;
  /** Domains of addresses this system speaks for, separated by spaces or commas. */
  domains: string;
  /** Whether a person without an account gets one, and with which role. */
  create: boolean;
  role: string;
  /** Lines such as `Redakcja = editor`; the first that fits decides about the role at every sign-in. */
  groups: string;
  groups_field: string;
}
export const providers = (): Provider[] => option<Provider[]>('sso_providers', []);
export const activeProviders = (): Provider[] => providers().filter((item) => item.on);
export const findProvider = (id: string): Provider | undefined => activeProviders().find((item) => item.id === id);
export const secretOf = (provider: Provider): string => decrypt(provider.secret);

const words = (text: string): string[] =>
  text
    .split(/[\s,;]+/)
    .map((word) => word.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
export const isTrusted = (email: string, domains: string): boolean =>
  /^[^\s@]+@[^\s@]+$/.test(email) && words(domains).includes(email.split('@')[1].toLowerCase());
/** Role that follows from the groups of a person, or nothing when no line fits. */
export function roleFor(groups: readonly string[], map: string): string | undefined {
  const own = new Set(groups.map((group) => group.trim().toLowerCase()));
  for (const line of map.split('\n')) {
    const at = line.lastIndexOf('=');
    const role = line.slice(at + 1).trim();
    if (at > 0 && own.has(line.slice(0, at).trim().toLowerCase()) && Object.hasOwn(roles(), role)) return role;
  }
  return undefined;
}
/** Lines of a map that name a role which does not exist or cannot be read. */
export const wrongGroups = (map: string): string[] =>
  map
    .split('\n')
    .filter((line) => line.trim() && (line.lastIndexOf('=') < 1 || !Object.hasOwn(roles(), line.slice(line.lastIndexOf('=') + 1).trim())));

/** What a system says about a person after they have signed in there. */
export interface Person {
  subject: string;
  email: string;
  name: string;
  groups: string[];
}
/** A login made of an address, free and in the form the site accepts. */
async function freeLogin(email: string): Promise<string> {
  const base = (
    email
      .split('@')[0]
      .normalize('NFKD')
      .replace(/[^\w.-]/g, '') || 'konto'
  )
    .slice(0, 40)
    .padEnd(3, '0');
  for (let turn = 1; ; turn++) {
    const login = turn === 1 ? base : `${base}-${turn > 50 ? randomBytes(3).toString('hex') : turn}`;
    if (!(await get('SELECT 1 AS found FROM {users} WHERE LOWER(login) = ?', login.toLowerCase()))) return login;
  }
}
/** An account for somebody of the firm. Its password is random and never told to anybody. */
export async function makeAccount({ email, name }: { email: string; name: string }, role: string): Promise<User> {
  return (await findUser(
    await saveUser({
      login: await freeLogin(email),
      email,
      name: name.slice(0, 190) || email.split('@')[0],
      role: Object.hasOwn(roles(), role) ? role : 'subscriber',
      password: `${randomBytes(32).toString('base64url')}aA1!`,
    }),
  ))!;
}
/** Changes the role of an account. The last administrator keeps theirs, whatever the firm says. */
export async function giveRole(user: User, role: string): Promise<User> {
  if (user.role === role) return user;
  try {
    await saveUser(
      { login: user.login, email: user.email, name: user.name, role, bio: user.bio, avatar_id: user.avatar_id, language: user.language },
      user.id,
    );
  } catch (error) {
    console.error('[company]', (error as Error).message);
  }
  return (await findUser(user.id))!;
}
/** The account of a person who has just proved who they are, made or joined when the rules allow it. */
export async function accountOf(provider: Provider, person: Person): Promise<User> {
  const email = person.email.trim().toLowerCase();
  if (!person.subject) throw new Error('System firmowy nie podał, kim jest ta osoba.');
  const known = await get('SELECT id, user_id FROM {identities} WHERE provider = ? AND subject = ?', provider.id, person.subject);
  let user = known && (await findUser(known.user_id));
  if (!user) {
    if (!isTrusted(email, provider.domains))
      throw new Error('Ten adres e-mail nie należy do Twojej firmy. Poproś administratora o dostęp.');
    const row = await get('SELECT id FROM {users} WHERE LOWER(email) = ? AND no_account = 0', email);
    user = row && (await findUser(row.id));
    const role = roleFor(person.groups, provider.groups);
    if (!user) {
      if (!provider.create) throw new Error('Nie masz tu jeszcze konta. Poproś administratora o dostęp.');
      user = await makeAccount({ email, name: person.name }, role ?? provider.role);
    }
    await insert('identities', { provider: provider.id, subject: person.subject, user_id: user.id, created_at: now(), seen_at: now() });
  } else await update('identities', known!.id, { seen_at: now() });
  if (user.disabled) throw new Error('To konto jest wyłączone.');
  const role = roleFor(person.groups, provider.groups);
  return role ? giveRole(user, role) : user;
}
/** Whether an account may sign in only with the system of the firm. An administrator keeps the password, as the way in when that system fails. */
export const isCompanyOnly = (user: User): boolean => !!option('sso_only') && !!user.external && !can(user, '*');

/* Short-lived marks: sign-ins under way and messages already used */
export async function putMark(mark: string, data: unknown, seconds: number): Promise<boolean> {
  await run('DELETE FROM {sso_marks} WHERE expires_at < ?', now());
  // The mark is unique in the database, so of two copies of one message only the first is stored.
  return insert('sso_marks', { mark, data: JSON.stringify(data), expires_at: new Date(Date.now() + seconds * 1000).toISOString() }).then(
    () => true,
    () => false,
  );
}
export async function readMark<T>(mark: string): Promise<T | null> {
  const row = await get('SELECT data FROM {sso_marks} WHERE mark = ? AND expires_at > ?', mark, now());
  return row ? (JSON.parse(row.data) as T) : null;
}
/** Takes a mark out; only one caller gets it. */
export async function takeMark<T>(mark: string): Promise<T | null> {
  const data = await readMark<T>(mark);
  return (await run('DELETE FROM {sso_marks} WHERE mark = ?', mark)).changes ? data : null;
}

export async function saveProvider(provider: Provider): Promise<void> {
  await setOption(
    'sso_providers',
    [...providers().filter((item) => item.id !== provider.id), provider].sort((a, b) => a.label.localeCompare(b.label)),
  );
}
export async function removeProvider(id: string): Promise<void> {
  await setOption(
    'sso_providers',
    providers().filter((item) => item.id !== id),
  );
  await run('DELETE FROM {identities} WHERE provider = ?', id);
}
export const identitiesOf = (userId: number): Promise<{ provider: string; seen_at: string }[]> =>
  all('SELECT provider, seen_at FROM {identities} WHERE user_id = ?', userId);
/** Address where a person of the firm proves once more who they are, for operations that ask others for a password. */
export async function confirmAddress(user: User, next: string): Promise<string> {
  const row = user.external
    ? await get('SELECT provider FROM {identities} WHERE user_id = ? ORDER BY seen_at DESC LIMIT 1', user.id)
    : undefined;
  return row && findProvider(row.provider) ? `/pressa/sso/${row.provider}/start?fresh=1&next=${encodeURIComponent(next)}` : '';
}
