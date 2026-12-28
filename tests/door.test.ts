import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { deviceMark, isKnownDevice, isListed, tellOfDevice, wrongAddresses } from '../src/core/door.ts';
import { all } from '../src/core/db.ts';
import { storeFile } from '../src/core/media.ts';
import { setOption } from '../src/core/options.ts';
import { knownOf, leaks, passwordFault, weakness } from '../src/core/passwords.ts';
import { withoutPlace } from '../src/core/place.ts';
import { consumeReset, createReset } from '../src/core/users.ts';
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { account, freshSite } from './setup.ts';

describe('passwords', () => {
  it('that are easy to guess are refused', () => {
    for (const bad of [
      'short',
      'Password123',
      'P@ssw0rd2026',
      'qwertyuiop',
      '1234567890',
      'aaaaaaaaaaaa',
      'hasło12345!',
      'poiuytrewq',
      'Password12345678',
      'zaq12wsx!!',
    ])
      expect(weakness(bad), bad).not.toBeNull();
    for (const good of [
      'zielony-traktor-7',
      'pressa-lokalnie',
      'uX8!kd02mmZq',
      '@!A238b5&c7$#97',
      'monkey-banana-apple',
      'mój pies lubi hasło i marchew',
    ])
      expect(weakness(good), good).toBeNull();
    expect(weakness('jankowalski12', ['jankowalski'])).toContain('loginie');
    expect(weakness('hanna.k@example.com', knownOf({ login: 'hk', email: 'hanna.k@example.com', name: 'Hanna K' }))).not.toBeNull();
    expect(weakness('jankowalski i dwa koty', ['jankowalski'])).toBeNull();
  });
  it('are compared with leaks here, so the service never learns them', async () => {
    let asked = '';
    // The fingerprint of "password" is 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8.
    const service = (async (url: string) => {
      asked = url;
      return new Response('1E4C9B93F3F0682250B6CF8331B7EE68FD8:52\r\nFFFFF:0');
    }) as unknown as typeof fetch;
    expect(await leaks('password', service)).toBe(52);
    expect(asked).toBe('https://api.pwnedpasswords.com/range/5BAA6');
    expect(await leaks('other', service)).toBe(0);
    expect(
      await leaks('password', (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch),
    ).toBeNull();
  });
  it('are checked also when a lost one is replaced, and a link works once', async () => {
    await freshSite();
    await account('boss', 'administrator');
    expect(await passwordFault('zielony-traktor-7')).toBeNull();
    const { token } = (await createReset('boss'))!;
    await expect(consumeReset(token, 'Password123')).rejects.toThrow('łatwe');
    expect(
      (await Promise.all([consumeReset(token, 'zielony-traktor-7'), consumeReset(token, 'zielony-traktor-8')])).filter(Boolean),
    ).toHaveLength(1);
  });
});
describe('the panel', () => {
  it('opens for listed addresses and ranges only', () => {
    const list = '203.0.113.7\n198.51.100.0/24, 2001:db8::/32';
    for (const [address, inside] of [
      ['203.0.113.7', true],
      ['203.0.113.8', false],
      ['198.51.100.200', true],
      ['::ffff:198.51.100.3', true],
      ['2001:db8:1::5', true],
      ['2001:db9::1', false],
      ['', false],
    ] as const)
      expect(isListed(address, list), address).toBe(inside);
    expect(isListed('1.2.3.4', '')).toBe(true);
    expect(wrongAddresses('1.2.3.4 1.2.3.4/33 example.com 1.2.3.4/ ::1/128 1.2.3.4/8/8')).toEqual([
      '1.2.3.4/33',
      'example.com',
      '1.2.3.4/',
      '1.2.3.4/8/8',
    ]);
    expect(wrongAddresses('::ffff:198.51.100.0/24 0.0.0.0/0 ::ffff:198.51.100.0/120')).toEqual(['::ffff:198.51.100.0/24', '0.0.0.0/0']);
    expect([isListed('198.51.100.9', '::ffff:198.51.100.0/120'), isListed('192.0.2.27', '::ffff:198.51.100.0/120')]).toEqual([true, false]);
    expect(isListed('9.9.9.9', 'nonsense')).toBe(false);
  });
  it('knows devices and tells about new ones', async () => {
    await freshSite();
    const [boss, other] = [await account('boss', 'administrator'), await account('other', 'editor')];
    expect([
      isKnownDevice(boss, deviceMark(boss)),
      isKnownDevice(boss, deviceMark(other)),
      isKnownDevice(boss, ''),
      isKnownDevice(boss),
    ]).toEqual([true, false, false, false]);
    await tellOfDevice(boss, '2.2.2.2', '<b>Browser</b>').catch(() => undefined);
    expect(JSON.stringify(await all('SELECT * FROM {mail_log}'))).toContain('boss');
  });
});
describe('the place of a photo', () => {
  const photo = (format: 'jpeg' | 'png' | 'webp' | 'avif') =>
    sharp({ create: { width: 40, height: 20, channels: 3, background: '#c33' } })
      .withExif({
        IFD0: { Copyright: 'Kowalska' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '52/1 13/1 4712/100', GPSLongitudeRef: 'E', GPSLongitude: '21/1 0/1 4200/100' },
      })
      .toFormat(format)
      .toBuffer();
  it('goes, and all the rest stays', async () => {
    for (const format of ['jpeg', 'png', 'webp', 'avif'] as const) {
      const before = await photo(format);
      const after = withoutPlace(before);
      expect(after.length, format).toBe(before.length);
      expect(after.equals(before), format).toBe(false);
      const [was, is] = await Promise.all(
        [before, after].map(async (file) => ({ meta: (await sharp(file).metadata()).exif!, raw: await sharp(file).raw().toBuffer() })),
      );
      expect(is.raw.equals(was.raw), format).toBe(true);
      expect(is.meta.includes('Kowalska'), format).toBe(true);
      // 4712/100 seconds, as the camera wrote them, in either order of bytes.
      const seconds = [Buffer.from([0x68, 0x12, 0, 0]), Buffer.from([0, 0, 0x12, 0x68])];
      expect(
        seconds.some((value) => was.meta.includes(value)),
        format,
      ).toBe(true);
      expect(
        seconds.some((value) => is.meta.includes(value)),
        format,
      ).toBe(false);
      expect(withoutPlace(after).equals(after) || withoutPlace(after).length === after.length).toBe(true);
    }
  });
  const XMP = (prefix: string) =>
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:${prefix}="http://ns.adobe.com/exif/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" ${prefix}:GPSLatitude="52,13.7N" dc:source="keep"><${prefix}:GPSLongitude>21,0.7E</${prefix}:GPSLongitude></rdf:Description></rdf:RDF></x:xmpmeta>`;
  const plainPicture = (format: 'jpeg' | 'png' | 'webp' | 'avif') =>
    sharp({ create: { width: 40, height: 20, channels: 3, background: '#c33' } })
      .withXmp(XMP('other'))
      .toFormat(format)
      .toBuffer();
  it('is found under any prefix, and in packed notes of a PNG', async () => {
    for (const format of ['jpeg', 'png', 'webp', 'avif'] as const) {
      const before = await plainPicture(format);
      const after = withoutPlace(before);
      const xmp = (await sharp(after).metadata()).xmp?.toString() ?? '';
      expect((await sharp(before).metadata()).xmp?.toString(), format).toContain('52,13.7N');
      expect([xmp.includes('52,13'), xmp.includes('21,0.7')], format).toEqual([false, false]);
      if (format !== 'png') expect(xmp, format).toContain('dc:source="keep"');
      expect((await sharp(after).raw().toBuffer()).equals(await sharp(before).raw().toBuffer()), format).toBe(true);
    }
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#c33' } })
      .png()
      .toBuffer();
    const chunk = (name: string, data: Buffer) => {
      const head = Buffer.alloc(8);
      head.writeUInt32BE(data.length);
      head.write(name, 4);
      const sum = Buffer.alloc(4);
      sum.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
      return Buffer.concat([head, data, sum]);
    };
    const put = (part: Buffer) => Buffer.concat([png.subarray(0, 33), part, png.subarray(33)]);
    expect(
      withoutPlace(put(chunk('zTXt', Buffer.concat([Buffer.from('Raw profile type xmp\0\0'), deflateSync(XMP('exif'))])))).equals(png),
    ).toBe(true);
    const comment = put(chunk('tEXt', Buffer.from('Comment\0GPS is a system')));
    expect(withoutPlace(comment)).toBe(comment);
  });
  it('is looked for in notes only, so the picture itself is never touched', async () => {
    const pixels = Buffer.alloc(300 * 30 * 3, 7);
    pixels.write(`${XMP('exif')}Exif\0\0II*\0\x08\0\0\0\x01\0\x25\x88`, 5000, 'latin1');
    const png = await sharp(pixels, { raw: { width: 300, height: 30, channels: 3 } })
      .png({ compressionLevel: 0, adaptiveFiltering: false })
      .toBuffer();
    expect(withoutPlace(png)).toBe(png);
    const jpeg = Buffer.concat([await sharp(png).jpeg().toBuffer(), Buffer.from(XMP('exif'))]);
    expect(withoutPlace(jpeg)).toBe(jpeg);
  });
  it('does not take long nor break on strange files', async () => {
    const start = Date.now();
    const segment = Buffer.concat([
      Buffer.from([0xff, 0xe1, 0xff, 0xff]),
      Buffer.from('http://ns.adobe.com/xap/1.0/\0'),
      Buffer.from('<a:GPSx '.repeat(9000)).subarray(0, 65504),
    ]);
    withoutPlace(Buffer.concat([Buffer.from([0xff, 0xd8]), ...Array.from({ length: 100 }, () => segment)]));
    const jpeg = await photo('jpeg');
    const avif = await photo('avif');
    for (let cut = 1; cut < 400; cut++) {
      withoutPlace(jpeg.subarray(0, cut));
      withoutPlace(avif.subarray(0, cut));
      const odd = Buffer.from(avif);
      odd[cut] = 255;
      withoutPlace(odd);
      const other = Buffer.from(jpeg);
      other[cut] = 255;
      withoutPlace(other);
    }
    for (const text of ['', 'II*', 'RIFF....WEBPEXIF']) withoutPlace(Buffer.from(text));
    expect(Date.now() - start).toBeLessThan(5000);
  });
  it('is removed on upload unless the owner wants to keep it', async () => {
    await freshSite();
    const boss = await account('boss', 'administrator');
    const file = await photo('jpeg');
    const read = async (): Promise<Buffer> =>
      readFileSync(`${process.env.DATA_DIR}/uploads/${(await storeFile('a.jpg', file, boss.id)).file}`);
    expect((await read()).equals(file)).toBe(false);
    const renamed = readFileSync(`${process.env.DATA_DIR}/uploads/${(await storeFile('a.gif', file, boss.id)).file}`);
    expect(renamed.equals(withoutPlace(file))).toBe(true);
    await setOption('strip_place', false);
    expect((await read()).equals(file)).toBe(true);
  });
});
