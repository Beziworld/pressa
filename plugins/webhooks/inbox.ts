import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { guessMap, memory, targetsOf, textOf, writeRow, type Plan, type Row } from '@/core/bring-rows';
import { secret } from '@/core/fields';
import { encrypt, option, setOption } from '@/core/options';
import type { Status } from '@/core/posts';
import { pathsOf, pick } from '@/core/sources';
import { inTurn } from '@/core/users';

/** An address where another program may put its data. Each piece becomes an entry, by a map the owner has set. */
export interface Inbox {
  id: string;
  name: string;
  /** Digest of the key in the address. */ key: string;
  /** Key of signatures, encrypted; empty when the sender does not sign. */ sign: string;
  type: string;
  status: Status;
  /** Path of a value that never changes, so a repeated message corrects the entry it has made. */ same: string;
  map: Record<string, string>;
  sample: Row | null;
  last: { at: string; ok: boolean; text: string } | null;
  /** The key itself, encrypted, until it has been shown once. */ fresh?: string;
}
export const OPTION = 'webhook_inboxes';
export const ORIGIN = '_webhook';
export const inboxes = (): Inbox[] => option<Inbox[]>(OPTION, []);
export const digest = (key: string): string => createHmac('sha256', 'inbox').update(key).digest('base64url');
async function keep(inbox: Inbox): Promise<void> {
  await setOption(
    OPTION,
    [...inboxes().filter((item) => item.id !== inbox.id), inbox].sort((a, b) => a.name.localeCompare(b.name)),
  );
}
export async function makeInbox(name: string, type: string): Promise<Inbox> {
  if (!name.trim()) throw new Error('Podaj nazwę.');
  const key = randomBytes(24).toString('base64url');
  const inbox: Inbox = {
    id: randomBytes(4).toString('hex'),
    name: name.trim().slice(0, 80),
    key: digest(key),
    sign: '',
    type,
    status: 'draft',
    same: '',
    map: {},
    sample: null,
    last: null,
    fresh: encrypt(key),
  };
  await keep(inbox);
  return inbox;
}
export async function changeInbox(id: string, values: Partial<Pick<Inbox, 'status' | 'same' | 'map'>> & { sign?: string }): Promise<void> {
  const inbox = inboxes().find((item) => item.id === id);
  if (!inbox) throw new Error('Nie ma takiego adresu.');
  await keep({ ...inbox, ...values, sign: values.sign ? encrypt(values.sign) : inbox.sign });
}
/** The key of a new address, once. */
export async function showKey(inbox: Inbox): Promise<string> {
  if (!inbox.fresh) return '';
  const { fresh, ...rest } = inbox;
  await keep(rest);
  return secret(fresh);
}
export const removeInbox = (id: string): Promise<void> =>
  setOption(
    OPTION,
    inboxes().filter((item) => item.id !== id),
  );
export async function mapOf(
  inbox: Inbox,
): Promise<{ targets: Awaited<ReturnType<typeof targetsOf>>; paths: string[]; map: Record<string, string> }> {
  const targets = (await targetsOf(inbox.type)).filter((target) => target.key !== 'id');
  const paths = pathsOf(inbox.sample ? [inbox.sample] : []);
  return { targets, paths, map: Object.keys(inbox.map).length ? inbox.map : guessMap(paths, targets) };
}
export const valueAt = (row: Row | null, place: string): string => (row && place ? textOf(pick(row, place)).slice(0, 100) : '');

/** Signatures used by most programs: a digest of the body, with or without the name of the method in front. */
export function isSigned(body: string, given: string | null, key: string): boolean {
  const real = createHmac('sha256', key).update(body).digest();
  const text = (given ?? '').trim().replace(/^sha256=/i, '');
  const read = /^[0-9a-f]{64}$/i.test(text) ? Buffer.from(text, 'hex') : Buffer.from(text, 'base64');
  return read.length === real.length && timingSafeEqual(read, real);
}
const SIGNATURES = ['x-pressa-signature', 'x-hub-signature-256', 'x-signature', 'x-webhook-signature', 'x-signature-256'];
const LARGEST = 1048576;
export async function receive(request: Request, key: string): Promise<Response> {
  const say = (status: number, data: object): Response => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
  const mark = digest(key);
  const inbox = inboxes().find((item) => item.key === mark);
  if (!inbox) return say(404, { error: 'Unknown address' });
  if (request.method !== 'POST') return say(405, { error: 'Send data with POST' });
  if (Number(request.headers.get('content-length')) > LARGEST) return say(413, { error: 'Too large' });
  const body = await request.text();
  if (body.length > LARGEST) return say(413, { error: 'Too large' });
  if (inbox.sign && !SIGNATURES.some((name) => isSigned(body, request.headers.get(name), secret(inbox.sign))))
    return say(401, { error: 'Wrong signature' });
  let data: unknown;
  try {
    data = (request.headers.get('content-type') ?? '').includes('x-www-form-urlencoded')
      ? Object.fromEntries(new URLSearchParams(body))
      : JSON.parse(body);
  } catch {
    return say(400, { error: 'The body is not JSON' });
  }
  const rows = (Array.isArray(data) ? data : [data])
    .filter((row): row is Row => !!row && typeof row === 'object' && !Array.isArray(row))
    .slice(0, 200);
  if (!rows.length) return say(400, { error: 'No object in the body' });
  // Two copies of one message must not make two entries.
  return inTurn(`inbox:${inbox.id}`, async () => {
    const now = inboxes().find((item) => item.id === inbox.id) ?? inbox;
    const note = (ok: boolean, text: string): Promise<void> =>
      keep({ ...now, sample: rows[0], last: { at: new Date().toISOString(), ok, text: text.slice(0, 300) } });
    // The first message only shows what comes, so that the owner can say what goes where.
    if (!now.map.title) {
      await note(true, '');
      return say(202, { ok: true, waiting: 'Set the map of fields in the panel' });
    }
    const plan: Plan = { type: now.type, map: now.map, key: '', mode: 'both', status: now.status, userId: null };
    const mind = memory();
    const ids: number[] = [];
    try {
      for (const row of rows) {
        const same = now.same ? textOf(pick(row, now.same)).slice(0, 180) : '';
        const known = same ? await entryOf(now.id, same) : null;
        const { post } = await writeRow(row, plan, mind, { known, at: pick, mark: same ? { [ORIGIN]: `${now.id}:${same}` } : {} });
        if (post) ids.push(post.id);
      }
    } catch (error) {
      if ('code' in (error as object)) throw error;
      await note(false, (error as Error).message);
      return say(422, { error: (error as Error).message });
    }
    await note(true, '');
    return say(200, { ok: true, ids });
  });
}
async function entryOf(inbox: string, same: string): Promise<number | null> {
  const { get } = await import('@/core/db');
  const row = await get(
    "SELECT m.post_id FROM {post_meta} m JOIN {posts} p ON p.id = m.post_id WHERE m.name = ? AND m.value = ? AND p.status != 'trash'",
    ORIGIN,
    JSON.stringify(`${inbox}:${same}`),
  );
  return row?.post_id ?? null;
}
