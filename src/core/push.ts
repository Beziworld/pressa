import { createCipheriv, createECDH, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { all, now, run } from './db.ts';
import { decrypt, encrypt, option, setOption } from './options.ts';
import { requestOutside } from './outside.ts';
import { siteUrl } from './render.ts';

/**
 * Notifications on phones and computers, as the browsers define them: RFC 8291 for the contents,
 * which the service that passes them on cannot read, and RFC 8292 for the proof of who sends.
 */
export interface Device {
  id: number;
  user_id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  name: string;
  created_at: string;
  seen_at: string;
}
export interface Push {
  title: string;
  body?: string;
  url?: string;
  tag?: string;
}
interface Keys {
  public: string;
  secret: string;
}
const text = (value: Buffer): string => value.toString('base64url');
const bytes = (value: string): Buffer => Buffer.from(value, 'base64url');

/** The key of the site. It is made once, because a new one would silence every device. */
export async function pushKeys(): Promise<Keys> {
  const known = option<Keys | null>('push_keys', null);
  if (known && decrypt(known.secret)) return known;
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { d, x, y } = privateKey.export({ format: 'jwk' }) as Record<'d' | 'x' | 'y', string>;
  const keys = { public: text(Buffer.concat([Buffer.from([4]), bytes(x), bytes(y)])), secret: encrypt(d) };
  await setOption('push_keys', keys);
  return keys;
}
const derive = (salt: Buffer, key: Buffer, info: Buffer, length: number): Buffer =>
  createHmac('sha256', createHmac('sha256', salt).update(key).digest())
    .update(info)
    .update(Buffer.from([1]))
    .digest()
    .subarray(0, length);
/** Encrypts a message for one device. The last two arguments are given only by tests. */
export function seal(message: Buffer, device: { p256dh: string; auth: string }, salt: Buffer = randomBytes(16), secret?: Buffer): Buffer {
  const own = createECDH('prime256v1');
  if (secret) own.setPrivateKey(secret);
  else own.generateKeys();
  const [theirs, mine] = [bytes(device.p256dh), own.getPublicKey()];
  const shared = derive(bytes(device.auth), own.computeSecret(theirs), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32);
  const cipher = createCipheriv(
    'aes-128-gcm',
    derive(salt, shared, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
    derive(salt, shared, Buffer.from('Content-Encoding: nonce\0'), 12),
  );
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  return Buffer.concat([
    salt,
    size,
    Buffer.from([mine.length]),
    mine,
    cipher.update(message),
    cipher.update(Buffer.from([2])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}
function proof(endpoint: string, keys: Keys): string {
  const point = bytes(keys.public);
  const key = createPrivateKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', d: decrypt(keys.secret), x: text(point.subarray(1, 33)), y: text(point.subarray(33)) },
  });
  const part = (value: object): string => text(Buffer.from(JSON.stringify(value)));
  const claim = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: siteUrl('/') })}`;
  return `vapid t=${claim}.${text(sign('sha256', Buffer.from(claim), { key, dsaEncoding: 'ieee-p1363' }))}, k=${keys.public}`;
}

export const devicesOf = (user: number): Promise<Device[]> =>
  all<Device>('SELECT * FROM {push_devices} WHERE user_id = ? ORDER BY id', user);
export async function addDevice(
  user: number,
  input: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } },
  name: string,
): Promise<void> {
  const [endpoint, p256dh, auth] = [String(input.endpoint ?? ''), String(input.keys?.p256dh ?? ''), String(input.keys?.auth ?? '')];
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 700 || bytes(p256dh).length !== 65 || bytes(auth).length !== 16)
    throw new Error('Nieprawidłowe dane.');
  await run('DELETE FROM {push_devices} WHERE endpoint = ?', endpoint);
  if ((await devicesOf(user)).length >= 10) throw new Error('Masz już 10 urządzeń. Usuń nieużywane.');
  await run(
    'INSERT INTO {push_devices} (user_id, endpoint, p256dh, auth, name, created_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    user,
    endpoint,
    p256dh,
    auth,
    name.slice(0, 80),
    now(),
    now(),
  );
}
export const removeDevice = async (user: number, id: number): Promise<void> => {
  await run('DELETE FROM {push_devices} WHERE id = ? AND user_id = ?', id, user);
};
/** Sends to one device. A device that is gone for good is forgotten. */
export async function pushTo(device: Device, message: Push): Promise<boolean> {
  const body = seal(
    Buffer.from(
      JSON.stringify({
        title: message.title.slice(0, 120),
        body: (message.body ?? '').slice(0, 400),
        url: message.url ?? '/admin',
        tag: message.tag ?? '',
      }),
    ),
    device,
  );
  const { status } = await requestOutside(device.endpoint, {
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: '86400',
      Authorization: proof(device.endpoint, await pushKeys()),
    },
    limit: 65536,
  });
  if (status === 404 || status === 410) {
    await run('DELETE FROM {push_devices} WHERE id = ?', device.id);
    return false;
  }
  if (status < 300) await run('UPDATE {push_devices} SET seen_at = ? WHERE id = ?', now(), device.id);
  return status < 300;
}
/**
 * Whatever the site writes to somebody who works on it also comes as a notification, on devices
 * where the person has asked for it. Only the subject goes out, so the lock screen of a phone
 * never shows what a customer has written.
 */
export async function pushForMail(message: { to: string; subject: string; html: string }): Promise<void> {
  const address = message.to.trim().toLowerCase();
  const devices = await all<Device>(
    `SELECT d.* FROM {push_devices} d JOIN {users} u ON u.id = d.user_id WHERE LOWER(u.email) = ?${address === String(option('admin_email')).toLowerCase() ? " OR u.role = 'administrator'" : ''}`,
    address,
  );
  if (!devices.length) return;
  const link = [...message.html.matchAll(/href="([^"]+)"/g)]
    .map((match) => match[1].replace(/&amp;/g, '&'))
    .find((url) => url.startsWith(siteUrl('/admin')));
  const url = link ? new URL(link).pathname + new URL(link).search : '/admin';
  await Promise.allSettled(devices.map((device) => pushTo(device, { title: message.subject, url })));
}
