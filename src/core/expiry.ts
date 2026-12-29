import { statfs } from 'node:fs/promises';
import { isIP } from 'node:net';
import { connect } from 'node:tls';
import { dataDir } from './db.ts';
import { mainLanguage, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { option, setOption, siteAddress } from './options.ts';
import { securityUntil } from './public-files.ts';
import { escapeHtml } from './util.ts';

/** Things that run out in silence: space on the disk, the certificate and the domain. They are checked once a day, and the owner hears about each of them once. */
export interface Expiry {
  at: string;
  disk?: { free: number; total: number };
  certificate?: { until: string; problem?: string };
  domain?: { name: string; until: string };
}
export type Worry = { what: 'disk' | 'certificate' | 'domain' | 'security'; text: string; urgent: boolean };
const DAY = 864e5;
const LOW = 500 * 1048576;

export async function diskSpace(): Promise<Expiry['disk'] | undefined> {
  try {
    const { bavail, blocks, bsize } = await statfs(dataDir());
    return blocks ? { free: Number(bavail) * Number(bsize), total: Number(blocks) * Number(bsize) } : undefined;
  } catch {
    return undefined;
  }
}
/** Asks the site for its certificate the way a browser does. */
export const certificateOf = (host: string, port = 443): Promise<Expiry['certificate'] | undefined> =>
  new Promise((resolve) => {
    const socket = connect({ host, port, ...(isIP(host) ? {} : { servername: host }), rejectUnauthorized: false, timeout: 10_000 }, () => {
      const { valid_to: until } = socket.getPeerCertificate();
      const problem = socket.authorized ? undefined : String(socket.authorizationError ?? '');
      socket.destroy();
      resolve(until ? { until: new Date(until).toISOString(), ...(problem ? { problem } : {}) } : undefined);
    });
    const stop = (): void => {
      socket.destroy();
      resolve(undefined);
    };
    socket.on('error', stop).on('timeout', stop);
  });
/** Asks the public register of domains (RDAP) when the domain has to be renewed. */
export async function domainOfSite(host: string, ask: typeof fetch = fetch): Promise<Expiry['domain'] | undefined> {
  if (isIP(host) || !host.includes('.') || /\.(test|local|localhost|internal|example)$/.test(host)) return undefined;
  const parts = host.replace(/^www\./, '').split('.');
  // The shortest name that has an owner is not known beforehand: example.co.uk has three parts.
  for (let from = parts.length - 2; from >= 0; from--) {
    const name = parts.slice(from).join('.');
    try {
      const answer = await ask(`https://rdap.org/domain/${encodeURIComponent(name)}`, {
        headers: { Accept: 'application/rdap+json' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!answer.ok) continue;
      const until = ((await answer.json()) as { events?: { eventAction?: string; eventDate?: string }[] }).events?.find(
        (event) => event.eventAction === 'expiration',
      )?.eventDate;
      if (until && Number.isFinite(Date.parse(until))) return { name, until: new Date(until).toISOString() };
    } catch {
      return undefined;
    }
  }
  return undefined;
}
export const lastExpiry = (): Expiry | null => option<Expiry | null>('expiry_last', null);
const days = (until: string): number => Math.floor((Date.parse(until) - Date.now()) / DAY);
export function worries(found = lastExpiry()): Worry[] {
  const list: Worry[] = [];
  // Known from the settings alone, so it needs no check of the server first.
  const valid = securityUntil();
  if (valid) {
    const left = days(valid.toISOString());
    if (left < 30)
      list.push({
        what: 'security',
        urgent: left < 0,
        text:
          left < 0
            ? t('Plik security.txt stracił ważność. Ustaw nową datę w Ustawieniach, w sekcji Pliki dla programów.')
            : t('Plik security.txt straci ważność za {count} dni. Przedłuż go w Ustawieniach, w sekcji Pliki dla programów.', {
                count: left,
              }),
      });
  }
  if (!found) return list;
  const { disk, certificate, domain } = found;
  if (disk && (disk.free < LOW || disk.free < disk.total * 0.03))
    list.push({
      what: 'disk',
      urgent: disk.free < LOW / 5,
      text: t('Na dysku zostało {size} MB. Gdy zabraknie miejsca, nie zapiszesz treści ani kopii.', {
        size: Math.round(disk.free / 1048576),
      }),
    });
  if (certificate) {
    const left = days(certificate.until);
    if (left < 0)
      list.push({ what: 'certificate', urgent: true, text: t('Certyfikat strony wygasł. Przeglądarki ostrzegają gości przed wejściem.') });
    else if (left < 14)
      list.push({
        what: 'certificate',
        urgent: left < 4,
        text: t('Certyfikat strony wygaśnie za {count} dni. Zwykle odnawia się sam, więc sprawdź go w panelu hostingu.', { count: left }),
      });
    else if (certificate.problem)
      list.push({
        what: 'certificate',
        urgent: true,
        text: t('Przeglądarki nie ufają certyfikatowi strony: {reason}.', { reason: certificate.problem }),
      });
  }
  if (domain) {
    const left = days(domain.until);
    if (left < 30)
      list.push({
        what: 'domain',
        urgent: left < 7,
        text:
          left < 0
            ? t('Domena {name} wygasła. Odnów ją u rejestratora, zanim ktoś ją przejmie.', { name: domain.name })
            : t('Domena {name} wygaśnie za {count} dni. Odnów ją u rejestratora.', { name: domain.name, count: left }),
      });
  }
  return list;
}
export async function checkExpiry(): Promise<Expiry> {
  const { protocol, hostname, port } = new URL(siteAddress());
  const local = isIP(hostname) !== 0 || hostname === 'localhost';
  const [disk, certificate, domain] = await Promise.all([
    diskSpace(),
    protocol === 'https:' && !local ? certificateOf(hostname, Number(port) || 443) : undefined,
    option('watch_domain') && !local ? domainOfSite(hostname) : undefined,
  ]);
  // A register that does not answer today does not make the known date disappear.
  const kept = option('watch_domain') && !domain ? lastExpiry()?.domain : domain;
  const found: Expiry = {
    at: new Date().toISOString(),
    ...(disk ? { disk } : {}),
    ...(certificate ? { certificate } : {}),
    ...(kept ? { domain: kept } : {}),
  };
  await setOption('expiry_last', found);
  const told = option<string[]>('expiry_told', []);
  const now = worries(found).map((worry) => ({ ...worry, mark: `${worry.what}:${worry.urgent ? 'urgent' : 'soon'}` }));
  const fresh = now.filter((worry) => !told.includes(worry.mark));
  await setOption(
    'expiry_told',
    now.map((worry) => worry.mark),
  );
  if (fresh.length && option('admin_email')) {
    const say = (text: string, values?: Record<string, string>): string => t(text, values, mainLanguage());
    await sendMail({
      topic: 'system',
      to: option('admin_email'),
      subject: say('Coś się kończy na Twojej stronie: {site}', { site: option('site_title') }),
      html: `<ul>${fresh.map((worry) => `<li>${escapeHtml(worry.text)}</li>`).join('')}</ul>`,
    }).catch((error) => console.error('[mail]', error.message));
  }
  return found;
}
