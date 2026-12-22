import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { record } from '../src/core/activity.ts';
import { deviceMark, isKnownDevice, isListed, isUsualPlace, tellOfDevice, wrongAddresses } from '../src/core/door.ts';
import { all } from '../src/core/db.ts';
import { storeFile } from '../src/core/media.ts';
import { setOption } from '../src/core/options.ts';
import { leaks, passwordFault, weakness } from '../src/core/passwords.ts';
import { withoutPlace } from '../src/core/place.ts';
import { consumeReset, createReset } from '../src/core/users.ts';
import { readFileSync } from 'node:fs';
import { account, freshSite } from './setup.ts';

describe('passwords', () => {
  it('that are easy to guess are refused', () => {
    for (const bad of ['short', 'Password123', 'P@ssw0rd2026', 'qwertyuiop', '1234567890', 'aaaaaaaaaaaa', 'hasło12345!', 'poiuytrewq']) expect(weakness(bad), bad).not.toBeNull();
    for (const good of ['zielony-traktor-7', 'pressa-lokalnie', 'uX8!kd02mmZq', 'mój pies lubi hasło i marchew']) expect(weakness(good), good).toBeNull();
    expect(weakness('jankowalski12', ['jankowalski'])).toContain('loginie');
    expect(weakness('jankowalski i dwa koty', ['jankowalski'])).toBeNull();
  });
  it('are compared with leaks here, so the service never learns them', async () => {
    let asked = '';
    // The fingerprint of "password" is 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8.
    const service = (async (url: string) => { asked = url; return new Response('1E4C9B93F3F0682250B6CF8331B7EE68FD8:52\r\nFFFFF:0'); }) as unknown as typeof fetch;
    expect(await leaks('password', service)).toBe(52);
    expect(asked).toBe('https://api.pwnedpasswords.com/range/5BAA6');
    expect(await leaks('other', service)).toBe(0);
    expect(await leaks('password', (async () => { throw new Error('offline'); }) as unknown as typeof fetch)).toBeNull();
  });
  it('are checked also when a lost one is replaced, and a link works once', async () => {
    await freshSite();
    await account('boss', 'administrator');
    expect(await passwordFault('zielony-traktor-7')).toBeNull();
    const { token } = (await createReset('boss'))!;
    await expect(consumeReset(token, 'Password123')).rejects.toThrow('łatwe');
    expect((await Promise.all([consumeReset(token, 'zielony-traktor-7'), consumeReset(token, 'zielony-traktor-8')])).filter(Boolean)).toHaveLength(1);
  });
});
describe('the panel', () => {
  it('opens for listed addresses and ranges only', () => {
    const list = '203.0.113.7\n198.51.100.0/24, 2001:db8::/32';
    for (const [address, inside] of [['203.0.113.7', true], ['203.0.113.8', false], ['198.51.100.200', true], ['::ffff:198.51.100.3', true], ['2001:db8:1::5', true], ['2001:db9::1', false], ['', false]] as const) expect(isListed(address, list), address).toBe(inside);
    expect(isListed('1.2.3.4', '')).toBe(true);
    expect(wrongAddresses('1.2.3.4 1.2.3.4/33 example.com 1.2.3.4/ ::1/128 1.2.3.4/8/8')).toEqual(['1.2.3.4/33', 'example.com', '1.2.3.4/', '1.2.3.4/8/8']);
    expect(isListed('9.9.9.9', 'nonsense')).toBe(false);
  });
  it('knows devices and tells about new ones', async () => {
    await freshSite();
    const [boss, other] = [await account('boss', 'administrator'), await account('other', 'editor')];
    expect([isKnownDevice(boss, deviceMark(boss)), isKnownDevice(boss, deviceMark(other)), isKnownDevice(boss, ''), isKnownDevice(boss)]).toEqual([true, false, false, false]);
    expect(await isUsualPlace(boss, '1.1.1.1')).toBe(true);
    await record(boss, 'Zalogowano.', '/admin/login', '1.1.1.1');
    expect([await isUsualPlace(boss, '1.1.1.1'), await isUsualPlace(boss, '2.2.2.2')]).toEqual([true, false]);
    // Failed attempts from somewhere do not make that place a usual one.
    await record(boss, 'Nieudane logowanie: błędny kod 2FA.', '/admin/login', '2.2.2.2');
    expect(await isUsualPlace(boss, '2.2.2.2')).toBe(false);
    await tellOfDevice(boss, '2.2.2.2', '<b>Browser</b>').catch(() => undefined);
    expect(JSON.stringify(await all('SELECT * FROM {mail_log}'))).toContain('boss');
  });
});
describe('the place of a photo', () => {
  const photo = (format: 'jpeg' | 'png' | 'webp' | 'avif') => sharp({ create: { width: 40, height: 20, channels: 3, background: '#c33' } }).withExif({ IFD0: { Copyright: 'Kowalska' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '52/1 13/1 4712/100', GPSLongitudeRef: 'E', GPSLongitude: '21/1 0/1 4200/100' } }).toFormat(format).toBuffer();
  it('goes, and all the rest stays', async () => {
    for (const format of ['jpeg', 'png', 'webp', 'avif'] as const) {
      const before = await photo(format);
      const after = withoutPlace(before);
      expect(after.length, format).toBe(before.length);
      expect(after.equals(before), format).toBe(false);
      const [was, is] = await Promise.all([before, after].map(async (file) => ({ meta: (await sharp(file).metadata()).exif!, raw: await sharp(file).raw().toBuffer() })));
      expect(is.raw.equals(was.raw), format).toBe(true);
      expect(is.meta.includes('Kowalska'), format).toBe(true);
      // 4712/100 seconds, as the camera wrote them, in either order of bytes.
      const seconds = [Buffer.from([0x68, 0x12, 0, 0]), Buffer.from([0, 0, 0x12, 0x68])];
      expect(seconds.some((value) => was.meta.includes(value)), format).toBe(true);
      expect(seconds.some((value) => is.meta.includes(value)), format).toBe(false);
      expect(withoutPlace(after).equals(after) || withoutPlace(after).length === after.length).toBe(true);
    }
  });
  it('is found in the other kind of notes too, and damaged files are left as they are', () => {
    const xmp = Buffer.from('....<x:xmpmeta><rdf exif:GPSLatitude="52,13.7N" dc:x="keep"><exif:GPSLongitude>21,0.7E</exif:GPSLongitude></rdf></x:xmpmeta>....');
    const next = withoutPlace(xmp).toString();
    expect([next.length === xmp.length, next.includes('52,13'), next.includes('21,0'), next.includes('dc:x="keep"')]).toEqual([true, false, false, true]);
    for (const text of ['Exif\0\0II*\0\xff\xff\xff\xff', 'Exif\0\0MM', 'eXIfII', '']) expect(withoutPlace(Buffer.from(text, 'latin1')).toString('latin1')).toBe(text);
  });
  it('is removed on upload unless the owner wants to keep it', async () => {
    await freshSite();
    const boss = await account('boss', 'administrator');
    const file = await photo('jpeg');
    const read = async (): Promise<Buffer> => readFileSync(`${process.env.DATA_DIR}/uploads/${(await storeFile('a.jpg', file, boss.id)).file}`);
    expect((await read()).equals(file)).toBe(false);
    await setOption('strip_place', false);
    expect((await read()).equals(file)).toBe(true);
  });
});
