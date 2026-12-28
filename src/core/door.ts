import { createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { BlockList, isIP } from 'node:net';
import path from 'node:path';
import { dataDir } from './db.ts';
import { t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { instanceKey, option } from './options.ts';
import { formatDate } from './posts.ts';
import { siteUrl } from './render.ts';
import type { User } from './users.ts';
import { escapeHtml } from './util.ts';

/** Who may come near the panel: addresses it is limited to, and news about devices not seen before. */
/** An IPv4 address as people write it, also when the server hands it over in the form of IPv6. */
export const bare = (address: string): string => address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
const lines = (list: string): string[] => list.split(/[\s,;]+/).filter(Boolean);
/** Lines of a list that are neither an address nor a range such as 203.0.113.0/24. */
export const wrongAddresses = (list: string): string[] =>
  lines(list).filter((line) => {
    const [address, size, more] = line.split('/');
    const kind = isIP(address);
    return (
      !kind ||
      more !== undefined ||
      (size !== undefined &&
        (!/^\d{1,3}$/.test(size) ||
          Number(size) < 1 ||
          Number(size) > (kind === 4 ? 32 : 128) ||
          (bare(address) !== address && Number(size) < 97)))
    );
  });
/** Whether an address is on the list; an empty list lets everybody in. */
export function isListed(address: string, list: string): boolean {
  if (!lines(list).length) return true;
  const known = compiled.get(list) ?? compile(list);
  const own = bare(address);
  return !!isIP(own) && known.check(own, isIP(own) === 4 ? 'ipv4' : 'ipv6');
}
/** Lists are read with every request and change once a year. */
const compiled = new Map<string, BlockList>();
function compile(list: string): BlockList {
  const known = new BlockList();
  for (const line of lines(list)) {
    if (wrongAddresses(line).length) continue;
    const [written, range] = line.split('/');
    const from = bare(written);
    // A range of IPv4 written as IPv6 counts the 96 bits in front of it.
    const size = range === undefined ? undefined : from === written ? Number(range) : Number(range) - 96;
    const kind = isIP(from) === 4 ? 'ipv4' : 'ipv6';
    if (size === undefined) known.addAddress(from, kind);
    else known.addSubnet(from, size, kind);
  }
  if (compiled.size > 20) compiled.clear();
  compiled.set(list, known);
  return known;
}
/**
 * The way back for an owner who has locked the door behind them: a variable of the server, or an
 * empty file named `open-panel` in the folder with data, which anybody with FTP can make.
 */
export const isDoorOpen = (): boolean => process.env.PRESSA_OPEN_PANEL === '1' || existsSync(path.join(dataDir(), 'open-panel'));
export const mayEnter = (address: string): boolean => isListed(address, option('panel_addresses')) || isDoorOpen();

/** A device is known by a cookie nobody can make up; another account on the same device has its own. */
export const deviceCookie = (user: User): string => `pressa_device_${user.id}`;
export const deviceMark = (user: User): string =>
  createHmac('sha256', instanceKey()).update(`device:${user.id}:${user.created_at}`).digest('base64url');
export function isKnownDevice(user: User, mark = ''): boolean {
  const [given, real] = [Buffer.from(mark), Buffer.from(deviceMark(user))];
  return given.length === real.length && timingSafeEqual(given, real);
}
export async function tellOfDevice(user: User, address: string, agent: string): Promise<void> {
  const say = (text: string, values?: Record<string, string>): string => t(text, values, user.language || undefined);
  const rows = [
    [say('Kiedy'), formatDate(new Date().toISOString(), { dateStyle: 'medium', timeStyle: 'short' })],
    [say('Adres IP'), address],
    [say('Przeglądarka'), agent.slice(0, 200)],
  ];
  await sendMail({
    topic: 'system',
    to: user.email,
    subject: say('Nowe urządzenie na Twoim koncie: {site}', { site: option('site_title') }),
    html: `<p>${escapeHtml(say('Ktoś zalogował się na konto {login} z urządzenia, którego nie znamy.', { login: user.login }))}</p><p>${rows.map(([label, value]) => `${escapeHtml(label)}: ${escapeHtml(value)}`).join('<br>')}</p><p>${escapeHtml(say('Jeśli to Ty, nic nie rób. Jeśli nie, zmień hasło i zakończ inne sesje:'))} <a href="${siteUrl('/admin/security')}">${siteUrl('/admin/security')}</a></p>`,
  });
}
