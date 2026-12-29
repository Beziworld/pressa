import { doAction } from './hooks.ts';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { dialect, all, count, get, insert, now, run, transaction, update } from './db.ts';
import { oldHash, settingOf } from './old-passwords.ts';
import { holds, roles, type KnownCapability } from './roles.ts';
import { option } from './options.ts';
import { knownOf, passwordFault } from './passwords.ts';
import { slugify } from './util.ts';

export interface User {
  id: number;
  login: string;
  email: string;
  name: string;
  slug: string;
  role: string;
  bio: string;
  /** What the person does, such as a position. */ job: string;
  /** Addresses of the person elsewhere, one in each line. */ links: string;
  avatar_id: number | null;
  language: string;
  created_at: string;
  disabled: number;
  /** Whether the person signs in with the system of a company. */ external: number;
  two_factor: number;
  /** When the person last used the site signed in. */ seen_at: string | null;
  /** Set until an invited person chooses a password. */ invited_at: string | null;
  /** Whether the person only signs texts and cannot sign in at all. */ no_account: number;
}
export type { Capability, KnownCapability } from './roles.ts';

export const can = (user: User | null | undefined, capability: KnownCapability): boolean => !!user && holds(user.role, capability);

const derive = promisify<string, Buffer, number, object, Buffer>(scrypt);
/**
 * Cost of scrypt. Five passes over 16 MB are about as hard to guess as one pass over 128 MB, and
 * they fit on hosting that gives the whole site 256 MB.
 */
const COST = { N: 16384, r: 8, p: 5 };
/** The numbers come from the database, so they may not ask for more than a sign-in can bear, nor for what scrypt does not know. */
const isCost = (N: number, r: number, p: number): boolean =>
  Number.isInteger(Math.log2(N)) && N > 1 && N <= 2 ** 17 && [r, p].every((size) => Number.isInteger(size) && size > 0 && size <= 16);
const FORMAT = `scrypt$${COST.N}$${COST.r}$${COST.p}$`;
/**
 * Whether the site may still go back by itself to a version that cannot read a hash with its cost.
 * For the two days when an update is watched, passwords keep the form which that version knows.
 */
function mayGoBack(): boolean {
  const watch = option<{ from: string; at: string } | null>('update_watch', null);
  return !!watch && /^(0\.|1\.0\.[0-2](?!\d))/.test(watch.from) && Date.now() - Date.parse(watch.at) < 2 * 864e5;
}
/** The cost stands in front of the salt, so it can be raised later without locking anybody out. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  if (mayGoBack()) return `scrypt$${salt.toString('hex')}$${(await derive(password, salt, 64, { ...COST, p: 1 })).toString('hex')}`;
  return `${FORMAT}${salt.toString('hex')}$${(await derive(password, salt, 64, COST)).toString('hex')}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (stored.startsWith('old$')) {
    const [, setting, ...rest] = stored.split('$');
    return verifyPassword(await oldHash(password, Buffer.from(setting, 'base64url').toString()), rest.join('$'));
  }
  const parts = stored.split('$').slice(1);
  // Hashes that do not name their cost were made with a single pass.
  const [N, r, p] = parts.length === 5 ? parts.splice(0, 3).map(Number) : [COST.N, COST.r, 1];
  if (!isCost(N, r, p)) return false;
  const [salt = '00', hash = ''] = parts;
  const actual = await derive(password, Buffer.from(salt, 'hex'), 64, { N, r, p, maxmem: 256 * N * r });
  const expected = Buffer.from(hash, 'hex');
  const same = expected.length === actual.length && timingSafeEqual(actual, expected);
  // The rest of the work, so that the time of a refusal does not tell which accounts exist.
  if (!same && p < COST.p) await derive(password, Buffer.from(salt, 'hex'), 64, { ...COST, p: COST.p - p });
  return same;
}

/** Takes over a password known only by its hash from another system. False when the kind of the hash is not known. */
export async function adoptPassword(userId: number, hash: string): Promise<boolean> {
  const setting = settingOf(hash);
  if (!setting) return false;
  await run(
    'UPDATE {users} SET password = ? WHERE id = ? AND no_account = 0',
    `old$${Buffer.from(setting).toString('base64url')}$${await hashPassword(hash)}`,
    userId,
  );
  return true;
}

const FIELDS =
  "id, login, email, name, slug, role, bio, job, COALESCE(links, '') AS links, avatar_id, language, created_at, disabled, seen_at, invited_at, no_account, (SELECT COUNT(*) FROM {identities} WHERE user_id = {users}.id) AS external, (SELECT COUNT(*) FROM {two_factor} WHERE user_id = {users}.id AND confirmed = 1) AS two_factor";
export const findUser = async (id: number | null | undefined): Promise<User | undefined> =>
  id ? get<User>(`SELECT ${FIELDS} FROM {users} WHERE id = ?`, id) : undefined;
export const userBySlug = (slug: string): Promise<User | undefined> => get<User>(`SELECT ${FIELDS} FROM {users} WHERE slug = ?`, slug);
export const listUsers = (): Promise<User[]> => all<User>(`SELECT ${FIELDS} FROM {users} ORDER BY name`);
export interface PeopleFilter {
  search?: string;
  role?: string;
  state?: string;
  sort?: string;
  page?: number;
  perPage?: number;
}
/** States an account may be asked for, each with its condition. */
const STATES: Record<string, string> = {
  invited: 'invited_at IS NOT NULL AND disabled = 0',
  disabled: 'disabled = 1 AND no_account = 0',
  pen: 'no_account = 1',
  plain: 'no_account = 0 AND (SELECT COUNT(*) FROM {two_factor} WHERE user_id = {users}.id AND confirmed = 1) = 0',
};
const PEOPLE_ORDER: Record<string, string> = {
  name: 'name, id',
  // Those who have never been here come last on every database.
  seen: 'CASE WHEN seen_at IS NULL THEN 1 ELSE 0 END, seen_at DESC, id',
  new: 'created_at DESC, id DESC',
};
/** Accounts that fit a filter, a page at a time. */
export async function queryUsers({ search = '', role = '', state = '', sort = 'name', page = 1, perPage = 50 }: PeopleFilter): Promise<{
  users: User[];
  total: number;
  pages: number;
}> {
  const wanted = search.trim().toLowerCase();
  const like = `%${wanted.replace(/[!%_]/g, '!$&')}%`;
  const [where, params]: [string[], (string | number)[]] = [['1 = 1'], []];
  if (wanted) {
    where.push(`(${['name', 'login', 'email'].map((column) => `LOWER(${column}) LIKE ? ESCAPE '!'`).join(' OR ')})`);
    params.push(like, like, like);
  }
  if (role) {
    where.push('role = ?');
    params.push(role);
  }
  if (Object.hasOwn(STATES, state)) where.push(STATES[state]);
  const filter = where.join(' AND ');
  const order = Object.hasOwn(PEOPLE_ORDER, sort) ? PEOPLE_ORDER[sort] : PEOPLE_ORDER.name;
  const total = await count(`SELECT COUNT(*) FROM {users} WHERE ${filter}`, ...params);
  const pages = Math.ceil(total / perPage);
  const at = Math.min(Math.max(1, page), pages || 1);
  const users = await all<User>(
    `SELECT ${FIELDS} FROM {users} WHERE ${filter} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...params,
    perPage,
    (at - 1) * perPage,
  );
  return { users, total, pages };
}
export const userCount = (): Promise<number> => count('SELECT COUNT(*) FROM {users}');
const lastAdmin = async (id: number): Promise<boolean> =>
  (await findUser(id))?.role === 'administrator' &&
  (await count("SELECT COUNT(*) FROM {users} WHERE role = 'administrator' AND disabled = 0 AND id != ?", id)) === 0;
/**
 * Changes who runs the site one at a time. Without it two administrators taken away at the same
 * moment would each see the other one and leave the site without anybody.
 */
const amongAdmins = <T>(work: () => Promise<T>): Promise<T> =>
  transaction(async () => {
    if ((await dialect()) !== 'sqlite') await all("SELECT id FROM {users} WHERE role = 'administrator' ORDER BY id FOR UPDATE");
    return work();
  });

export interface UserInput {
  login: string;
  email: string;
  name: string;
  role: string;
  bio?: string;
  job?: string;
  links?: string;
  password?: string;
  avatar_id?: number | null;
  language?: string;
}
/**
 * Whether a login or an address already opens the account of somebody else. Both can be typed when
 * signing in, so a login must not equal the address of another person, nor the other way round.
 */
async function isTaken(login: string, email: string, id: number): Promise<boolean> {
  if (await get('SELECT 1 AS found FROM {users} WHERE (login = ? OR email = ?) AND id != ?', login, email, id)) return true;
  const present = id ? await findUser(id) : undefined;
  // Details that stay as they were are accepted, so a clash from the past does not keep anybody from changing the rest.
  const [asEmail, asLogin] = [present?.login === login ? '' : login.toLowerCase(), present?.email === email ? '' : email.toLowerCase()];
  return !!(await get(
    "SELECT 1 AS found FROM {users} WHERE ((email <> '' AND LOWER(email) = ?) OR (login <> '' AND LOWER(login) = ?)) AND id != ?",
    asEmail,
    asLogin,
    id,
  ));
}
export async function saveUser(data: UserInput, id?: number): Promise<number> {
  const login = data.login.trim();
  const email = data.email.trim();
  if (!/^[\w.@-]{3,60}$/.test(login)) throw new Error('Login: od 3 do 60 znaków, litery bez polskich znaków, cyfry, kropka, myślnik.');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Podaj poprawny adres e-mail.');
  if (!roles()[data.role]) throw new Error('Nieznana rola.');
  if (await isTaken(login, email, id ?? 0)) throw new Error('Taki login albo e-mail już istnieje.');
  const problem =
    !id || data.password ? await passwordFault(data.password ?? '', knownOf({ login, email, name: data.name }), data.role) : null;
  if (problem) throw new Error(problem);
  // Whoever only signs texts gets a login from an invitation, never by a change of the details.
  if (id && (await findUser(id))?.no_account) throw new Error('Ta osoba nie ma konta. Najpierw załóż jej konto.');
  const values: Record<string, unknown> = {
    login,
    email,
    name: data.name.trim() || login,
    role: data.role,
    bio: data.bio ?? '',
    avatar_id: data.avatar_id ?? null,
    language: data.language ?? '',
  };
  if (data.job !== undefined) values.job = data.job.trim().slice(0, 190);
  if (data.links !== undefined) values.links = data.links.trim().slice(0, 2000);
  if (data.password) Object.assign(values, { password: await hashPassword(data.password), password_at: now(), invited_at: null });
  if (id) {
    const previous = (await findUser(id))!;
    const write = (): Promise<void> => update('users', id, values);
    if (data.role === 'administrator') await write();
    else
      await amongAdmins(async () => {
        if (await lastAdmin(id)) throw new Error('To ostatni administrator, nie można zmienić jego roli.');
        await write();
      });
    if (data.password) await endAccess(id);
    await doAction('user.updated', (await findUser(id))!, previous);
    return id;
  }
  const created = await insert('users', { ...values, slug: await freeSlug(data.name || login), created_at: now() });
  await doAction('user.created', (await findUser(created))!);
  return created;
}

/** The end of the address of an author, not taken by anybody yet. */
export async function freeSlug(name: string): Promise<string> {
  const slug = slugify(name) || 'autor';
  return (await userBySlug(slug)) ? `${slug}-${Date.now().toString(36)}` : slug;
}

/** Switches an account off: it stays with everything it has written, and nobody can sign in to it or use its keys. */
export async function disableUser(id: number): Promise<void> {
  const user = await findUser(id);
  if (!user || user.disabled) return;
  await amongAdmins(async () => {
    if (await lastAdmin(id)) throw new Error('To ostatni administrator, nie można go wyłączyć.');
    await update('users', id, { disabled: 1 });
  });
  await endAccess(id);
  await doAction('user.updated', (await findUser(id))!, user);
}
export async function enableUser(id: number): Promise<void> {
  const user = await findUser(id);
  if (!user?.disabled) return;
  if (user.no_account) throw new Error('Ta osoba nie ma konta. Najpierw załóż jej konto.');
  await update('users', id, { disabled: 0 });
  await doAction('user.updated', (await findUser(id))!, user);
}

export async function deleteUser(id: number, inheritor: number): Promise<void> {
  const user = await findUser(id);
  if (!user) return;
  await amongAdmins(async () => {
    if (await lastAdmin(id)) throw new Error('Nie można usunąć ostatniego administratora.');
    await run('UPDATE {posts} SET author_id = ? WHERE author_id = ?', inheritor, id);
    await run('DELETE FROM {users} WHERE id = ?', id);
  });
  await doAction('user.deleted', user);
}

export const digest = (token: string): string => createHash('sha256').update(token).digest('hex');
/** Checked for unknown logins as well, so the response time does not reveal which accounts exist. */
const DUMMY = `${FORMAT}${'00'.repeat(16)}$${'00'.repeat(64)}`;

export async function authenticate(login: string, password: string): Promise<User | null> {
  // The login of one person may equal the address of another, and the password tells whose account is meant.
  const rows = await all('SELECT id, password FROM {users} WHERE login = ? OR email = ? ORDER BY id', login, login);
  let row = rows[0];
  let valid = await verifyPassword(password, row?.password ?? DUMMY);
  for (const other of rows.slice(1))
    if (!valid) {
      row = other;
      valid = await verifyPassword(password, row.password);
    }
  // A password brought from another system, or kept at a lower cost, gets a present hash as soon as it is known.
  if (row && valid && !row.password.startsWith(FORMAT) && (row.password.startsWith('old$') || !mayGoBack()))
    await run('UPDATE {users} SET password = ? WHERE id = ? AND password = ?', await hashPassword(password), row.id, row.password);
  const user = row && valid ? (await findUser(row.id))! : null;
  return user?.disabled ? null : user;
}
export interface Device {
  agent: string;
  address: string;
}
export interface Session {
  id: string;
  agent: string;
  address: string;
  created_at: string;
  expires_at: string;
  current: boolean;
}
export async function startSession(
  userId: number,
  days = 14,
  device: Device = { agent: '', address: '' },
  provider: string | null = null,
): Promise<string> {
  const owner = await findUser(userId);
  if (owner?.no_account) throw new Error('Ta osoba nie ma konta.');
  const token = randomBytes(32).toString('base64url');
  const { hours } = sessionRule(owner?.role ?? '');
  const life = Math.min(days * 864e5, hours ? hours * 36e5 : Infinity);
  await run('DELETE FROM {sessions} WHERE expires_at < ?', now());
  await insert('sessions', {
    token: digest(token),
    user_id: userId,
    expires_at: new Date(Date.now() + life).toISOString(),
    agent: device.agent.slice(0, 250),
    address: device.address.slice(0, 60),
    created_at: now(),
    seen_at: now(),
    provider,
  });
  await run('UPDATE {users} SET seen_at = ?, invited_at = NULL WHERE id = ?', now(), userId);
  return token;
}
/** Rules of a role: how long passwords have to be and how long somebody stays signed in. Zero means no rule of its own. */
export interface RoleRule {
  role: string;
  length?: number;
  age?: number;
  hours?: number;
  idle?: number;
}
export const sessionRule = (role: string): Required<Omit<RoleRule, 'role'>> => {
  const rule = option<RoleRule[]>('role_rules', []).find((item) => item.role === role);
  return { length: Number(rule?.length) || 0, age: Number(rule?.age) || 0, hours: Number(rule?.hours) || 0, idle: Number(rule?.idle) || 0 };
};
/** Whether the password of an account is older than the rule of its role allows. */
export async function isPasswordOld(user: User): Promise<boolean> {
  const { age } = sessionRule(user.role);
  if (!age) return false;
  const row = await get('SELECT password_at, created_at FROM {users} WHERE id = ?', user.id);
  return Date.now() - Date.parse(row?.password_at ?? row?.created_at) > age * 864e5;
}
export async function sessionUser(token?: string): Promise<User | null> {
  const row = token
    ? await get('SELECT user_id, provider, seen_at, created_at FROM {sessions} WHERE token = ? AND expires_at > ?', digest(token), now())
    : undefined;
  const user = row && (await findUser(row.user_id));
  if (!row || !user || user.disabled) return null;
  const { idle, hours } = sessionRule(user.role);
  const seen = Date.parse(row.seen_at ?? row.created_at);
  // A rule made stricter reaches people who are already signed in.
  if ((idle && Date.now() - seen > idle * 6e4) || (hours && Date.now() - Date.parse(row.created_at) > hours * 36e5)) {
    await run('DELETE FROM {sessions} WHERE token = ?', digest(token!));
    return null;
  }
  if (Date.now() - seen > 6e4) {
    await run('UPDATE {sessions} SET seen_at = ? WHERE token = ?', now(), digest(token!));
    await run('UPDATE {users} SET seen_at = ? WHERE id = ?', now(), user.id);
  }
  if (row.provider) {
    const [{ findProvider }, { stillWorks }] = await Promise.all([import('./company.ts'), import('./oidc.ts')]);
    const provider = findProvider(row.provider);
    if (!provider || (provider.kind !== 'saml' && !(await stillWorks(provider, user.id)))) return null;
  }
  return user;
}
export const endSession = async (token?: string): Promise<void> => {
  if (token) await run('DELETE FROM {sessions} WHERE token = ?', digest(token));
};

/** Open sessions of an account. The identifier is a digest of the stored one and cannot be used to sign in. */
export const listSessions = async (userId: number, token?: string): Promise<Session[]> =>
  (await all('SELECT * FROM {sessions} WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC', userId, now())).map((row) => ({
    id: digest(row.token),
    agent: row.agent,
    address: row.address,
    created_at: row.created_at,
    expires_at: row.expires_at,
    current: !!token && row.token === digest(token),
  }));
/** Ends one session, or every session but the current one. */
export async function endSessions(userId: number, token: string | undefined, id?: string): Promise<number> {
  const rows = (await all('SELECT token FROM {sessions} WHERE user_id = ?', userId)).filter((row) =>
    id ? digest(row.token) === id : !token || row.token !== digest(token),
  );
  for (const row of rows) await run('DELETE FROM {sessions} WHERE token = ?', row.token);
  return rows.length;
}

/** Removes sessions, password links and unfinished sign-ins that have expired. */
export async function pruneAccess(): Promise<number> {
  let removed = 0;
  for (const table of ['sessions', 'password_resets', 'login_challenges', 'passkey_challenges'])
    removed += (await run(`DELETE FROM {${table}} WHERE expires_at < ?`, now())).changes;
  return removed;
}

/** Signs the account out everywhere, including sign-ins that wait for the second step, and removes its API keys and passkeys, because a stranger could have added them. */
export async function endAccess(userId: number): Promise<void> {
  await run('DELETE FROM {sessions} WHERE user_id = ?', userId);
  await run('DELETE FROM {login_challenges} WHERE user_id = ?', userId);
  await run('DELETE FROM {api_tokens} WHERE user_id = ?', userId);
  await run('DELETE FROM {passkeys} WHERE user_id = ?', userId);
}

const turns = new Map<string, Promise<unknown>>();
/** Runs sign-in attempts from one address or to one account one after another, so that a burst cannot get ahead of the limit. */
export async function inTurn<T>(address: string, work: () => Promise<T>): Promise<T> {
  const mine = (turns.get(address) ?? Promise.resolve()).then(work, work);
  turns.set(address, mine);
  try {
    return await mine;
  } finally {
    if (turns.get(address) === mine) turns.delete(address);
  }
}
export async function checkPassword(userId: number, password: string): Promise<boolean> {
  const row = await get('SELECT password FROM {users} WHERE id = ?', userId);
  return verifyPassword(password, row?.password ?? DUMMY);
}

/**
 * Makes a link for a new password. An account that is already known has to be named by its number:
 * a text comes from a person, and an address then counts before a login that looks the same.
 */
export async function createReset(who: string | number, hours = 1): Promise<{ user: User; token: string } | null> {
  const row =
    typeof who === 'number'
      ? await get('SELECT id FROM {users} WHERE id = ? AND disabled = 0', who)
      : ((await get('SELECT id FROM {users} WHERE email = ? AND disabled = 0', who)) ??
        (await get('SELECT id FROM {users} WHERE login = ? AND disabled = 0', who)));
  if (!row) return null;
  const token = randomBytes(32).toString('base64url');
  await run('DELETE FROM {password_resets} WHERE user_id = ? OR expires_at < ?', row.id, now());
  await insert('password_resets', { token: digest(token), user_id: row.id, expires_at: new Date(Date.now() + hours * 36e5).toISOString() });
  return { user: (await findUser(row.id))!, token };
}
/** The account a link for a new password belongs to, while the link works. */
export async function resetOwner(token: string): Promise<User | undefined> {
  const row = await get('SELECT user_id FROM {password_resets} WHERE token = ? AND expires_at > ?', digest(token), now());
  return row && findUser(row.user_id);
}
export async function consumeReset(token: string, password: string): Promise<boolean> {
  const row = await get('SELECT user_id FROM {password_resets} WHERE token = ? AND expires_at > ?', digest(token), now());
  if (!row) return false;
  const user = (await findUser(row.user_id))!;
  const problem = await passwordFault(password, knownOf(user), user.role);
  if (problem) throw new Error(problem);
  const hash = await hashPassword(password);
  return transaction(async () => {
    // Two requests with the same link may come at once, and only one of them may use it, before it expires.
    if (!(await run('DELETE FROM {password_resets} WHERE token = ? AND expires_at > ?', digest(token), now())).changes) return false;
    await update('users', row.user_id, { password: hash, password_at: now(), invited_at: null });
    await run('DELETE FROM {password_resets} WHERE user_id = ?', row.user_id);
    await endAccess(row.user_id);
    return true;
  });
}
