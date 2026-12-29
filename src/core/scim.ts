import { randomBytes, timingSafeEqual } from 'node:crypto';
import { giveRole, isTrusted, makeAccount, roleFor } from './company.ts';
import { all, count, get, insert, now, run, transaction, update } from './db.ts';
import { option, setOption } from './options.ts';
import { siteUrl } from './render.ts';
import { can, digest, disableUser, enableUser, findUser, saveUser, type User } from './users.ts';

/**
 * SCIM 2.0: the system of the firm makes, changes and switches off accounts by itself. It sees
 * only accounts with an address in the domains it was trusted with. An account is never removed
 * with its content; it is switched off, and that ends its sessions and keys at once.
 */
const USER = 'urn:ietf:params:scim:schemas:core:2.0:User';
const GROUP = 'urn:ietf:params:scim:schemas:core:2.0:Group';
const LIST = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
export class ScimError extends Error {
  readonly status: number;
  readonly kind?: string;
  constructor(status: number, message: string, kind?: string) {
    super(message);
    this.status = status;
    this.kind = kind;
  }
}
export async function newScimToken(): Promise<string> {
  const token = `scim_${randomBytes(32).toString('base64url')}`;
  await setOption('scim_token', digest(token));
  return token;
}
export function isScimKey(header: string | null): boolean {
  const given = Buffer.from(digest(header?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? ''));
  const real = Buffer.from(option<string>('scim_token', ''));
  return given.length === real.length && timingSafeEqual(given, real);
}

const seen = (user: User | undefined): user is User => !!user && !user.no_account && isTrusted(user.email, option('scim_domains'));
const find = async (id: string): Promise<User> => {
  const user = /^\d{1,15}$/.test(id) ? await findUser(Number(id)) : undefined;
  if (!seen(user)) throw new ScimError(404, 'User not found');
  return user;
};
async function userJson(user: User): Promise<Record<string, unknown>> {
  const row = await get('SELECT external_id FROM {users} WHERE id = ?', user.id);
  const groups = await all(
    'SELECT g.id, g.name FROM {scim_groups} g JOIN {scim_members} m ON m.group_id = g.id WHERE m.user_id = ? ORDER BY g.id',
    user.id,
  );
  return {
    schemas: [USER],
    id: String(user.id),
    ...(row?.external_id ? { externalId: row.external_id } : {}),
    userName: user.email,
    displayName: user.name,
    name: { formatted: user.name },
    active: !user.disabled,
    emails: [{ value: user.email, type: 'work', primary: true }],
    groups: groups.map((group) => ({ value: String(group.id), display: group.name })),
    meta: { resourceType: 'User', created: user.created_at, location: siteUrl(`/api/scim/v2/Users/${user.id}`) },
  };
}
async function groupJson(
  group: { id: number; name: string; external_id: string | null },
  members = true,
): Promise<Record<string, unknown>> {
  const people = members ? await all('SELECT user_id FROM {scim_members} WHERE group_id = ? ORDER BY user_id', group.id) : [];
  return {
    schemas: [GROUP],
    id: String(group.id),
    ...(group.external_id ? { externalId: group.external_id } : {}),
    displayName: group.name,
    ...(members ? { members: people.map((row) => ({ value: String(row.user_id) })) } : {}),
    meta: { resourceType: 'Group', location: siteUrl(`/api/scim/v2/Groups/${group.id}`) },
  };
}

/** The only filters that systems of firms use: one property equal to a value. */
function readFilter(filter: string | null): { name: string; value: string } | null {
  if (!filter) return null;
  const match = /^\s*([\w.[\] "=]+?)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(filter);
  if (!match) throw new ScimError(400, 'Only filters of the form `userName eq "x"` are supported', 'invalidFilter');
  return { name: match[1].toLowerCase().replace(/\[.*?\]/, ''), value: match[2].replace(/\\(.)/g, '$1') };
}
const page = (url: URL): { start: number; size: number } => ({
  start: Math.max(1, Number(url.searchParams.get('startIndex')) || 1),
  size: Math.min(200, Math.max(0, Number(url.searchParams.get('count') ?? 100) || 0)),
});
const answer = (total: number, start: number, items: unknown[]) => ({
  schemas: [LIST],
  totalResults: total,
  startIndex: start,
  itemsPerPage: items.length,
  Resources: items,
});

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
/** Some systems send words in place of true and false. */
const flag = (value: unknown): boolean => value === true || /^true$/i.test(String(value));
interface Wanted {
  email?: string;
  name?: string;
  active?: boolean;
  external?: string;
}
function wanted(body: any): Wanted {
  const emails = Array.isArray(body.emails) ? body.emails : [];
  const email =
    text(emails.find((item: any) => item?.primary)?.value) ||
    text(emails[0]?.value) ||
    (text(body.userName).includes('@') ? text(body.userName) : '');
  const name =
    text(body.displayName) ||
    text(body.name?.formatted) ||
    [text(body.name?.givenName), text(body.name?.familyName)].filter(Boolean).join(' ');
  return {
    ...(email ? { email: email.toLowerCase() } : {}),
    ...(name ? { name } : {}),
    ...(body.active === undefined ? {} : { active: flag(body.active) }),
    ...(text(body.externalId) ? { external: text(body.externalId).slice(0, 190) } : {}),
  };
}
async function apply(user: User, { email, name, active, external }: Wanted): Promise<User> {
  if (email && !isTrusted(email, option('scim_domains')))
    throw new ScimError(400, 'This domain is not on the list of trusted domains', 'invalidValue');
  if ((email && email !== user.email.toLowerCase()) || (name && name !== user.name))
    await saveUser(
      {
        login: user.login,
        email: email ?? user.email,
        name: name ?? user.name,
        role: user.role,
        bio: user.bio,
        avatar_id: user.avatar_id,
        language: user.language,
      },
      user.id,
    ).catch((error) => {
      throw new ScimError(409, (error as Error).message, 'uniqueness');
    });
  if (external) await update('users', user.id, { external_id: external });
  if (active === false && !user.disabled)
    await disableUser(user.id).catch((error) => {
      throw new ScimError(400, (error as Error).message);
    });
  if (active === true && user.disabled) await enableUser(user.id);
  return (await findUser(user.id))!;
}
/** The role follows the groups; without any group from the map the role stays as it is. */
async function settleRole(userId: number): Promise<void> {
  const user = await findUser(userId);
  const groups = (
    await all('SELECT g.name FROM {scim_groups} g JOIN {scim_members} m ON m.group_id = g.id WHERE m.user_id = ?', userId)
  ).map((row) => String(row.name));
  const role = roleFor(groups, option('scim_groups'));
  // Without a line of its own nobody loses the right to manage the site by joining a group for everybody.
  if (seen(user)) await giveRole(user, role ?? (option('scim_groups').trim() && !can(user, '*') ? option('scim_role') : user.role));
}

async function users(method: string, id: string, url: URL, body: any): Promise<{ status: number; data?: unknown }> {
  if (!id && method === 'GET') {
    const filter = readFilter(url.searchParams.get('filter'));
    const { start, size } = page(url);
    const by =
      filter &&
      (
        {
          username: 'LOWER(email) = ?',
          'emails.value': 'LOWER(email) = ?',
          emails: 'LOWER(email) = ?',
          externalid: 'external_id = ?',
          id: 'id = ?',
        } as Record<string, string>
      )[filter.name];
    if (filter && !by) throw new ScimError(400, `Filtering by ${filter.name} is not supported`, 'invalidFilter');
    const value = filter
      ? by!.includes('email')
        ? filter.value.toLowerCase()
        : by === 'id = ?'
          ? Number(filter.value) || 0
          : filter.value
      : null;
    const rows = await all(
      `SELECT id, email FROM {users} WHERE no_account = 0${by ? ` AND ${by}` : ''} ORDER BY id`,
      ...(by ? [value] : []),
    );
    const known = rows.filter((row) => isTrusted(row.email, option('scim_domains')));
    return {
      status: 200,
      data: answer(
        known.length,
        start,
        await Promise.all(known.slice(start - 1, start - 1 + size).map(async (row) => userJson((await findUser(row.id))!))),
      ),
    };
  }
  if (!id && method === 'POST') {
    const data = wanted(body);
    if (!data.email || !isTrusted(data.email, option('scim_domains')))
      throw new ScimError(400, 'userName or emails must hold an address in a trusted domain', 'invalidValue');
    if (await get('SELECT 1 AS found FROM {users} WHERE LOWER(email) = ?', data.email))
      throw new ScimError(409, 'This user already exists', 'uniqueness');
    const user = await makeAccount({ email: data.email, name: data.name ?? '' }, option('scim_role'));
    return { status: 201, data: await userJson(await apply(user, data)) };
  }
  if (!id) throw new ScimError(405, 'Method not allowed');
  const user = await find(id);
  if (method === 'GET') return { status: 200, data: await userJson(user) };
  if (method === 'PUT') return { status: 200, data: await userJson(await apply(user, wanted(body))) };
  if (method === 'DELETE') {
    await apply(user, { active: false });
    await transaction(async () => {
      await run('DELETE FROM {scim_members} WHERE user_id = ?', user.id);
      await update('users', user.id, { external_id: null });
    });
    return { status: 204 };
  }
  if (method !== 'PATCH') throw new ScimError(405, 'Method not allowed');
  const change: any = {};
  for (const operation of operations(body)) {
    if (!/^(add|replace)$/i.test(operation.op)) continue;
    const at = operation.path.toLowerCase();
    if (!at && operation.value && typeof operation.value === 'object')
      for (const [name, value] of Object.entries(operation.value)) put(change, name.toLowerCase(), value);
    else put(change, at, operation.value);
  }
  return { status: 200, data: await userJson(await apply(user, wanted(change))) };
}
/** Puts a property named by a path, such as `name.formatted` or `emails[type eq "work"].value`, where `wanted` looks for it. */
function put(change: any, path: string, value: unknown): void {
  if (path === 'active') change.active = value;
  else if (path === 'username') change.userName = value;
  else if (path === 'displayname') change.displayName = value;
  else if (path === 'externalid') change.externalId = value;
  else if (path === 'emails') change.emails = value;
  else if (/^emails\[.*\]\.value$/.test(path)) change.emails = [{ value, primary: true }];
  else if (path === 'name' && value && typeof value === 'object') change.name = { ...change.name, ...value };
  else if (/^name\.\w+$/.test(path))
    change.name = {
      ...change.name,
      [{ formatted: 'formatted', givenname: 'givenName', familyname: 'familyName' }[path.slice(5)] ?? 'other']: value,
    };
}
const operations = (body: any): { op: string; path: string; value: any }[] => {
  const found = Object.entries(body ?? {}).find(([name]) => name.toLowerCase() === 'operations')?.[1];
  if (!Array.isArray(found) || found.length > 1000) throw new ScimError(400, 'Operations are missing', 'invalidSyntax');
  return found.map((item) => ({ op: String(item?.op ?? ''), path: String(item?.path ?? ''), value: item?.value }));
};

async function groups(method: string, id: string, url: URL, body: any): Promise<{ status: number; data?: unknown }> {
  type Group = { id: number; name: string; external_id: string | null };
  const people = async (list: unknown): Promise<number[]> => {
    const ids: number[] = [];
    for (const item of [list ?? []].flat()) {
      const user = await findUser(Number((item as any)?.value ?? item) || 0);
      if (seen(user)) ids.push(user.id);
    }
    return ids;
  };
  const join = async (group: number, ids: number[]): Promise<void> => {
    for (const user of new Set(ids))
      if (!(await get('SELECT 1 AS found FROM {scim_members} WHERE group_id = ? AND user_id = ?', group, user)))
        await insert('scim_members', { group_id: group, user_id: user });
  };
  const membersOf = async (group: number): Promise<number[]> =>
    (await all('SELECT user_id FROM {scim_members} WHERE group_id = ?', group)).map((row) => Number(row.user_id));
  const bare = /members/i.test(url.searchParams.get('excludedAttributes') ?? '');
  if (!id && method === 'GET') {
    const filter = readFilter(url.searchParams.get('filter'));
    if (filter && !['displayname', 'externalid'].includes(filter.name))
      throw new ScimError(400, `Filtering by ${filter.name} is not supported`, 'invalidFilter');
    const where = filter ? ` WHERE ${filter.name === 'displayname' ? 'name' : 'external_id'} = ?` : '';
    const { start, size } = page(url);
    const total = await count(`SELECT COUNT(*) FROM {scim_groups}${where}`, ...(filter ? [filter.value] : []));
    const rows = size
      ? await all<Group>(
          `SELECT * FROM {scim_groups}${where} ORDER BY id LIMIT ? OFFSET ?`,
          ...(filter ? [filter.value] : []),
          size,
          start - 1,
        )
      : [];
    return { status: 200, data: answer(total, start, await Promise.all(rows.map((group) => groupJson(group, !bare)))) };
  }
  if (!id && method === 'POST') {
    const name = text(body.displayName).slice(0, 190);
    if (!name) throw new ScimError(400, 'displayName is missing', 'invalidValue');
    if (await get('SELECT 1 AS found FROM {scim_groups} WHERE name = ?', name))
      throw new ScimError(409, 'This group already exists', 'uniqueness');
    const made = await insert('scim_groups', { name, external_id: text(body.externalId).slice(0, 190) || null, created_at: now() });
    const ids = await people(body.members);
    await join(made, ids);
    for (const user of ids) await settleRole(user);
    return { status: 201, data: await groupJson((await get<Group>('SELECT * FROM {scim_groups} WHERE id = ?', made))!) };
  }
  if (!id) throw new ScimError(405, 'Method not allowed');
  const group = await get<Group>('SELECT * FROM {scim_groups} WHERE id = ?', Number(id) || 0);
  if (!group) throw new ScimError(404, 'Group not found');
  if (method === 'GET') return { status: 200, data: await groupJson(group, !bare) };
  const before = await membersOf(group.id);
  if (method === 'DELETE') {
    await run('DELETE FROM {scim_groups} WHERE id = ?', group.id);
    for (const user of before) await settleRole(user);
    return { status: 204 };
  }
  const drop = async (ids: number[]): Promise<void> => {
    for (const user of ids) await run('DELETE FROM {scim_members} WHERE group_id = ? AND user_id = ?', group.id, user);
  };
  const rename = async (value: unknown): Promise<void> => {
    if (text(value)) await update('scim_groups', group.id, { name: text(value).slice(0, 190) });
  };
  if (method === 'PUT') {
    await rename(body.displayName);
    await drop(before);
    await join(group.id, await people(body.members));
  } else if (method === 'PATCH') {
    for (const { op, path: at, value } of operations(body)) {
      const one = /^members\[value eq "([^"]+)"\]$/i.exec(at)?.[1];
      if (/^remove$/i.test(op)) {
        if (one) await drop([Number(one) || 0]);
        else if (/^members$/i.test(at)) await drop(value === undefined ? before : await people(value));
        continue;
      }
      if (/^displayname$/i.test(at)) await rename(value);
      else if (/^members$/i.test(at)) {
        if (/^replace$/i.test(op)) await drop(await membersOf(group.id));
        await join(group.id, await people(value));
      } else if (!at && value && typeof value === 'object') {
        await rename(value.displayName);
        if (value.members) {
          if (/^replace$/i.test(op)) await drop(await membersOf(group.id));
          await join(group.id, await people(value.members));
        }
      }
    }
  } else throw new ScimError(405, 'Method not allowed');
  for (const user of new Set([...before, ...(await membersOf(group.id))])) await settleRole(user);
  return { status: 200, data: await groupJson((await get<Group>('SELECT * FROM {scim_groups} WHERE id = ?', group.id))!) };
}

const PLACE = (path: string): object => ({ meta: { location: siteUrl(`/api/scim/v2/${path}`) } });
const SETUP = (): object => ({
  schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
  patch: { supported: true },
  bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
  filter: { supported: true, maxResults: 200 },
  changePassword: { supported: false },
  sort: { supported: false },
  etag: { supported: false },
  authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'The key from the panel', primary: true }],
  ...PLACE('ServiceProviderConfig'),
});
const TYPES = (): object[] =>
  [
    ['User', '/Users', USER],
    ['Group', '/Groups', GROUP],
  ].map(([name, endpoint, schema]) => ({
    schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'],
    id: name,
    name,
    endpoint,
    schema,
    ...PLACE(`ResourceTypes/${name}`),
  }));
const field = (name: string, type = 'string', more: object = {}): object => ({
  name,
  type,
  multiValued: false,
  required: false,
  caseExact: false,
  mutability: 'readWrite',
  returned: 'default',
  uniqueness: 'none',
  ...more,
});
const SCHEMAS = (): object[] => [
  {
    id: USER,
    name: 'User',
    attributes: [
      field('userName', 'string', { required: true, uniqueness: 'server' }),
      field('displayName'),
      field('active', 'boolean'),
      field('externalId'),
      field('name', 'complex', { subAttributes: [field('formatted'), field('givenName'), field('familyName')] }),
      field('emails', 'complex', { multiValued: true, subAttributes: [field('value'), field('primary', 'boolean'), field('type')] }),
    ],
    ...PLACE(`Schemas/${USER}`),
  },
  {
    id: GROUP,
    name: 'Group',
    attributes: [
      field('displayName', 'string', { required: true }),
      field('members', 'complex', { multiValued: true, subAttributes: [field('value')] }),
    ],
    ...PLACE(`Schemas/${GROUP}`),
  },
];
/** Answers one request of the system of the firm. */
export async function answerScim(method: string, path: string, url: URL, body: any): Promise<{ status: number; data?: unknown }> {
  const [kind = '', id = '', more] = path.split('/').filter(Boolean).map(decodeURIComponent);
  if (more !== undefined) throw new ScimError(404, 'Not found');
  if (['POST', 'PUT', 'PATCH'].includes(method) && (!body || typeof body !== 'object' || Array.isArray(body)))
    throw new ScimError(400, 'The body must be a JSON object', 'invalidSyntax');
  if (kind === 'Users') return users(method, id, url, body);
  if (kind === 'Groups') return groups(method, id, url, body);
  if (method !== 'GET') throw new ScimError(405, 'Method not allowed');
  if (kind === 'ServiceProviderConfig') return { status: 200, data: SETUP() };
  const lists: Record<string, any[]> = { ResourceTypes: TYPES(), Schemas: SCHEMAS() };
  if (!Object.hasOwn(lists, kind)) throw new ScimError(404, 'Not found');
  if (!id) return { status: 200, data: answer(lists[kind].length, 1, lists[kind]) };
  const one = lists[kind].find((item) => item.id === id);
  if (!one) throw new ScimError(404, 'Not found');
  return { status: 200, data: one };
}
