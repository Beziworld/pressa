import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { all, get, insert, now, run } from './db.ts';
import { option, siteAddress } from './options.ts';
import { digest, findUser, type User } from './users.ts';

/**
 * Sign-in with a passkey (WebAuthn): the device proves that it holds a key made for this site,
 * after it has checked the person with a finger, a face or a PIN. That is two proofs at once, so
 * no code is asked for. The key works for this address only, so a false site gets nothing.
 */
const MINUTES = 5;
/** Kinds of signatures by their COSE number: ECDSA P-256, Ed25519 and RSA. */
export const ALGORITHMS = [-7, -8, -257];
const PRESENT = 0x01;
const VERIFIED = 0x04;

const site = (): { origin: string; host: string } => {
  const { origin, hostname } = new URL(siteAddress());
  return { origin, host: hostname };
};
const bytes = (value: unknown): Buffer => Buffer.from(String(value ?? ''), 'base64url');
const sha256 = (data: Buffer | string): Buffer => createHash('sha256').update(data).digest();
/** What a device keeps next to the key instead of the login. */
const handle = (user: User): string => sha256(`${site().host}:${user.id}:${user.created_at}`).toString('base64url');

export interface Passkey {
  id: number;
  name: string;
  created_at: string;
  used_at: string | null;
}
export const listPasskeys = (userId: number): Promise<Passkey[]> =>
  all<Passkey>('SELECT id, name, created_at, used_at FROM {passkeys} WHERE user_id = ? ORDER BY id', userId);
export const removePasskey = async (userId: number, id: number): Promise<boolean> =>
  (await run('DELETE FROM {passkeys} WHERE id = ? AND user_id = ?', id, userId)).changes > 0;

/** A question the device has to answer within a few minutes. `user` ties it to the account that adds a key. */
export async function askDevice(user: User | null): Promise<Record<string, unknown>> {
  const challenge = randomBytes(32).toString('base64url');
  await run('DELETE FROM {passkey_challenges} WHERE expires_at < ?', now());
  await insert('passkey_challenges', {
    token: digest(challenge),
    user_id: user?.id ?? null,
    expires_at: new Date(Date.now() + MINUTES * 6e4).toISOString(),
  });
  const { host } = site();
  if (!user) return { challenge, host };
  const known = (await all<{ credential: string }>('SELECT credential FROM {passkeys} WHERE user_id = ?', user.id)).map(
    (row) => row.credential,
  );
  return {
    challenge,
    host,
    name: option('site_title'),
    user: { id: handle(user), name: user.login, label: user.name || user.login },
    known,
    algorithms: ALGORITHMS,
  };
}
/** Checks what the browser says about the question, and uses the question up. */
async function readClient(data: Buffer, type: string, userId: number | null): Promise<boolean> {
  let client: { type?: string; challenge?: string; origin?: string; crossOrigin?: boolean };
  try {
    client = JSON.parse(data.toString('utf8'));
  } catch {
    return false;
  }
  if (client?.type !== type || client.origin !== site().origin || client.crossOrigin === true || typeof client.challenge !== 'string')
    return false;
  const token = digest(client.challenge);
  const row = await get<{ user_id: number | null }>(
    'SELECT user_id FROM {passkey_challenges} WHERE token = ? AND expires_at > ?',
    token,
    now(),
  );
  if (!row || (row.user_id === null ? null : Number(row.user_id)) !== userId) return false;
  return (await run('DELETE FROM {passkey_challenges} WHERE token = ?', token)).changes > 0;
}
/** The device has to answer for this site, and must have checked the person. */
function readDevice(data: Buffer): number | null {
  if (data.length < 37 || !data.subarray(0, 32).equals(sha256(site().host)) || (data[32] & (PRESENT | VERIFIED)) !== (PRESENT | VERIFIED))
    return null;
  return data.readUInt32BE(33);
}

export interface NewKey {
  credential?: unknown;
  client?: unknown;
  device?: unknown;
  key?: unknown;
  algorithm?: unknown;
}
/** Adds a key to an account whose owner has just given the password. */
export async function addPasskey(user: User, input: NewKey, name: string): Promise<void> {
  const failed = new Error('Nie udało się dodać klucza. Spróbuj jeszcze raz.');
  const [credential, algorithm, key] = [bytes(input.credential), Number(input.algorithm), bytes(input.key)];
  if (credential.length < 16 || credential.length > 1023 || !ALGORITHMS.includes(algorithm) || key.length > 2000) throw failed;
  if (!(await readClient(bytes(input.client), 'webauthn.create', user.id))) throw failed;
  const counter = readDevice(bytes(input.device));
  if (counter === null) throw failed;
  try {
    const made = createPublicKey({ key, format: 'der', type: 'spki' });
    if (made.asymmetricKeyType !== { '-7': 'ec', '-8': 'ed25519', '-257': 'rsa' }[String(algorithm)]) throw failed;
  } catch {
    throw failed;
  }
  const text = credential.toString('base64url');
  if (await get('SELECT 1 AS found FROM {passkeys} WHERE mark = ?', digest(text))) throw new Error('Ten klucz jest już dodany.');
  await insert('passkeys', {
    user_id: user.id,
    mark: digest(text),
    credential: text,
    public_key: key.toString('base64'),
    algorithm,
    counter: String(counter),
    name: name.trim().slice(0, 100) || 'Passkey',
    created_at: now(),
    used_at: null,
  });
}

export interface Answer {
  credential?: unknown;
  client?: unknown;
  device?: unknown;
  signature?: unknown;
}
/** The account a device answers for, or null when anything at all is wrong. */
export async function checkPasskey(input: Answer): Promise<User | null> {
  const [client, device, signature] = [bytes(input.client), bytes(input.device), bytes(input.signature)];
  if (!(await readClient(client, 'webauthn.get', null))) return null;
  const row = await get<{ id: number; user_id: number; public_key: string; algorithm: number; counter: string }>(
    'SELECT * FROM {passkeys} WHERE mark = ?',
    digest(bytes(input.credential).toString('base64url')),
  );
  const counter = readDevice(device);
  if (!row || counter === null) return null;
  const key = createPublicKey({ key: Buffer.from(row.public_key, 'base64'), format: 'der', type: 'spki' });
  if (!verify(Number(row.algorithm) === -8 ? null : 'sha256', Buffer.concat([device, sha256(client)]), key, signature)) return null;
  // A device that counts its answers and falls behind has been copied. Keys shared between devices always say 0.
  const before = Number(row.counter);
  if ((counter > 0 || before > 0) && counter <= before) return null;
  if (
    !(await run('UPDATE {passkeys} SET counter = ?, used_at = ? WHERE id = ? AND counter = ?', String(counter), now(), row.id, row.counter))
      .changes
  )
    return null;
  return (await findUser(row.user_id)) ?? null;
}
