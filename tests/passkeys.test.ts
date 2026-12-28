import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { beforeEach, expect, it } from 'vitest';
import { get, run } from '../src/core/db.ts';
import { setOption } from '../src/core/options.ts';
import { addPasskey, askDevice, checkPasskey, listPasskeys, removePasskey } from '../src/core/passkeys.ts';
import { saveUser, type User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

const ORIGIN = 'https://site.example';
const sha256 = (data: string | Buffer): Buffer => createHash('sha256').update(data).digest();
/** A device that keeps one key and answers as browsers do. */
class Device {
  id = randomBytes(32);
  counter = 0;
  readonly keys: { publicKey: KeyObject; privateKey: KeyObject };
  readonly algorithm: number;
  constructor(keys: { publicKey: KeyObject; privateKey: KeyObject } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), algorithm = -7) {
    this.keys = keys;
    this.algorithm = algorithm;
  }
  data(host = 'site.example', flags = 5): Buffer {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.counter);
    return Buffer.concat([sha256(host), Buffer.from([flags]), count]);
  }
  client(type: string, challenge: unknown, origin = ORIGIN): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }
  make(challenge: unknown, origin?: string) {
    return {
      credential: this.id.toString('base64url'),
      client: this.client('webauthn.create', challenge, origin).toString('base64url'),
      device: this.data().toString('base64url'),
      key: this.keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
      algorithm: this.algorithm,
    };
  }
  answer(
    challenge: unknown,
    { origin, host, flags, type = 'webauthn.get' }: { origin?: string; host?: string; flags?: number; type?: string } = {},
  ) {
    this.counter++;
    const [data, client] = [this.data(host, flags), this.client(type, challenge, origin)];
    return {
      credential: this.id.toString('base64url'),
      client: client.toString('base64url'),
      device: data.toString('base64url'),
      signature: sign(this.algorithm === -8 ? null : 'sha256', Buffer.concat([data, sha256(client)]), this.keys.privateKey).toString(
        'base64url',
      ),
    };
  }
}
let ola: User;
const ask = async (user: User | null = null): Promise<unknown> => (await askDevice(user)).challenge;
beforeEach(async () => {
  await freshSite();
  await setOption('site_url', ORIGIN);
  ola = await account('ola', 'editor');
});

it('lets in with every kind of key, each answer once', async () => {
  for (const device of [
    new Device(),
    new Device(generateKeyPairSync('ed25519'), -8),
    new Device(generateKeyPairSync('rsa', { modulusLength: 2048 }), -257),
  ]) {
    await addPasskey(ola, device.make(await ask(ola)), 'Phone');
    const answer = device.answer(await ask());
    expect((await checkPasskey(answer))?.id).toBe(ola.id);
    expect(await checkPasskey(answer)).toBeNull();
  }
  expect(await listPasskeys(ola.id)).toHaveLength(3);
});
it('refuses another site, a person not checked, a changed answer and a copied device', async () => {
  const device = new Device();
  await addPasskey(ola, device.make(await ask(ola)), '');
  for (const wrong of [
    { origin: 'https://fake.example' },
    { host: 'fake.example' },
    { flags: 1 },
    { flags: 4 },
    { type: 'webauthn.create' },
  ])
    expect(await checkPasskey(device.answer(await ask(), wrong))).toBeNull();
  expect(await checkPasskey(device.answer('made-up'))).toBeNull();
  const forged = device.answer(await ask());
  expect(await checkPasskey({ ...forged, signature: new Device().answer('x').signature })).toBeNull();
  expect(await checkPasskey(new Device().answer(await ask()))).toBeNull();
  expect(await checkPasskey({})).toBeNull();
  expect((await checkPasskey(device.answer(await ask())))?.id).toBe(ola.id);
  device.counter = 1;
  expect(await checkPasskey(device.answer(await ask()))).toBeNull();
  const late = await ask();
  await run("UPDATE {passkey_challenges} SET expires_at = '2020-01-01T00:00:00.000Z'");
  device.counter = 50;
  expect(await checkPasskey(device.answer(late))).toBeNull();
});
it('ties a new key to the account that asked, and keeps no key twice', async () => {
  const jan = await account('jan', 'editor');
  const device = new Device();
  await expect(addPasskey(jan, device.make(await ask(ola)), '')).rejects.toThrow();
  await expect(addPasskey(ola, device.make(await ask()), '')).rejects.toThrow();
  await expect(addPasskey(ola, device.make(await ask(ola), 'https://fake.example'), '')).rejects.toThrow();
  await expect(addPasskey(ola, { ...device.make(await ask(ola)), algorithm: -257 }, '')).rejects.toThrow();
  await addPasskey(ola, device.make(await ask(ola)), 'Phone');
  await expect(addPasskey(jan, device.make(await ask(jan)), '')).rejects.toThrow();
  // The question of somebody who adds a key does not open the door.
  expect(await checkPasskey(device.answer(await ask(ola)))).toBeNull();
  const [{ id }] = await listPasskeys(ola.id);
  expect(await removePasskey(jan.id, id)).toBe(false);
  expect(await removePasskey(ola.id, id)).toBe(true);
});
it('goes away with a changed password', async () => {
  await addPasskey(ola, new Device().make(await ask(ola)), '');
  await saveUser({ ...ola, password: 'another-long-password' }, ola.id);
  expect(await listPasskeys(ola.id)).toEqual([]);
  expect(await get('SELECT 1 AS found FROM {passkeys}')).toBeUndefined();
});
