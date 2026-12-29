import { randomBytes } from 'node:crypto';
import { all, get, insert, json, now, run, update } from '@/core/db';
import { secret } from '@/core/fields';
import { readCode, signHub, type SiteStatus } from '@/core/hub';
import { t } from '@/core/i18n';
import { decrypt, encrypt, option } from '@/core/options';
import { sendMail } from '@/core/mail';
import { escapeHtml } from '@/core/util';
import { askService } from '../shop/links';
import {
  beginOutage,
  certificates,
  daysLeft,
  endOutage,
  forgetHealth,
  noteCertificate,
  noteLook,
  pruneHealth,
  type Certificate,
} from './health';

export interface Site {
  id: number;
  name: string;
  url: string;
  secret: string;
  group_name: string;
  status: SiteStatus | null;
  seen_at: string | null;
  fails: number;
  down_since: string | null;
  problem: string;
  created_at: string;
  certificate?: Certificate;
}
const hydrate = (row: any, certs: Map<number, Certificate>): Site => ({
  ...row,
  certificate: certs.get(Number(row.id)),
  id: Number(row.id),
  fails: Number(row.fails),
  status: json<SiteStatus | null>(row.status, null),
});
const withCerts = async (rows: any[]): Promise<Site[]> => {
  const certs = rows.length ? await certificates(rows.map((row) => Number(row.id))) : new Map<number, Certificate>();
  return rows.map((row) => hydrate(row, certs));
};
export const sites = async (group = ''): Promise<Site[]> =>
  withCerts(await all(`SELECT * FROM {hub_sites} ${group ? 'WHERE group_name = ?' : ''} ORDER BY name, id`, ...(group ? [group] : [])));
export const findSite = async (id: number): Promise<Site | null> => {
  const row = await get('SELECT * FROM {hub_sites} WHERE id = ?', id);
  return row ? (await withCerts([row]))[0] : null;
};
export const groups = async (): Promise<string[]> =>
  (await all<{ name: string }>("SELECT DISTINCT group_name AS name FROM {hub_sites} WHERE group_name <> '' ORDER BY group_name")).map(
    (row) => row.name,
  );

/** Asks a site for something. The call is signed and can be used once. */
export async function ask<T = any>(site: Pick<Site, 'url' | 'secret'>, action: string, data?: unknown, wait = 60_000): Promise<T> {
  const body = JSON.stringify({ action, data });
  const [stamp, once] = [String(Date.now()), randomBytes(18).toString('base64url')];
  const { data: answer } = await askService(new URL(site.url).hostname, `${site.url}/pressa/hub`, {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'x-hub-time': stamp,
      'x-hub-once': once,
      'x-hub-mark': signHub(decrypt(site.secret), stamp, once, body),
    },
    signal: AbortSignal.timeout(wait),
  });
  if (!answer || typeof answer !== 'object') throw new Error('Witryna odpowiedziała czymś innym niż Pressa.');
  return answer as T;
}
export async function addSite(code: string, group: string): Promise<Site> {
  const { url, secret: key } = readCode(code);
  if (await get('SELECT 1 AS found FROM {hub_sites} WHERE url = ?', url)) throw new Error('Ta witryna już tu jest.');
  const status = await ask<SiteStatus>({ url, secret: encrypt(key) }, 'status');
  const id = await insert('hub_sites', {
    name: String(status.name).slice(0, 190),
    url,
    secret: encrypt(key),
    group_name: group.trim().slice(0, 60),
    status: JSON.stringify(status),
    seen_at: now(),
    fails: 0,
    down_since: null,
    problem: '',
    created_at: now(),
  });
  return (await findSite(id))!;
}
export async function dropSite(site: Site): Promise<void> {
  // The site forgets the secret as well; one that does not answer can be untied in its own panel.
  await ask(site, 'leave', undefined, 10_000).catch(() => undefined);
  await run('DELETE FROM {hub_sites} WHERE id = ?', site.id);
  await forgetHealth(site.id);
}
/** Reads the state of a site and writes it down. */
export async function refresh(site: Site, action: 'status' | 'check' = 'status'): Promise<SiteStatus> {
  const status = await ask<SiteStatus>(site, action, undefined, 45_000);
  await update('hub_sites', site.id, { status: JSON.stringify(status), name: String(status.name).slice(0, 190), seen_at: now() });
  return status;
}

/** What is wrong with a site that works, in a few words each. */
export function worries(site: Site, at = Date.now()): string[] {
  const { status } = site;
  const left = daysLeft(site.certificate, at);
  const certificate =
    left !== null && (left < 0 ? t('certyfikat wygasł') : t('certyfikat niedługo wygaśnie, dni do końca: {days}', { days: left }));
  if (!status) return certificate ? [certificate] : [];
  return [
    certificate,
    status.flaws > 0 && t('ma znaną lukę'),
    status.tampered && t('zmienione pliki aplikacji'),
    status.mail && t('poczta nie wychodzi'),
    status.late.length > 0 && t('zadania się spóźniają'),
    (!status.backup || at - Date.parse(status.backup.created) > 8 * 864e5) && t('brak kopii z ostatniego tygodnia'),
    status.closed && t('zamknięta dla gości'),
  ].filter((item): item is string => !!item);
}

const settings = (): Record<string, any> => option('plugin_sites', {});
/** Tells the people who look after the sites: by e-mail, on Slack and in Teams. One way that fails does not stop the others. */
export async function tell(title: string, text: string, link = ''): Promise<void> {
  const { emails = '', slack, teams } = settings();
  const send = async (address: string, body: unknown): Promise<void> => {
    if (/^https:\/\//.test(address))
      await askService(new URL(address).hostname, address, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
  };
  const plain = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const results = await Promise.allSettled([
    ...String(emails)
      .split(/[\s,;]+/)
      .filter((one) => one.includes('@'))
      .slice(0, 20)
      .map((to) =>
        sendMail({
          to,
          subject: title,
          html: `<p>${escapeHtml(text)}</p>${link ? `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>` : ''}`,
        }),
      ),
    send(secret(slack), { text: `*${plain(title)}*\n${plain(text)}${link ? `\n${link}` : ''}` }),
    // The form that Workflows of Teams take: a message with one card.
    send(secret(teams), {
      type: 'message',
      attachments: [
        {
          contentType: 'application/vnd.microsoft.card.adaptive',
          content: {
            $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
            type: 'AdaptiveCard',
            version: '1.4',
            body: [
              { type: 'TextBlock', text: title, weight: 'Bolder', size: 'Medium', wrap: true },
              { type: 'TextBlock', text, wrap: true },
            ],
            ...(link ? { actions: [{ type: 'Action.OpenUrl', title: t('Otwórz'), url: link }] } : {}),
          },
        },
      ],
    }),
  ]);
  for (const one of results) if (one.status === 'rejected') console.error('[sites]', (one.reason as Error).message);
}

/** Whether the front page of a site opens, as an empty text or what is wrong. A page closed for maintenance on purpose counts as opening. */
export const isUp = async (site: Site): Promise<string> => (await visit(site)).problem;
/** Opens the front page and measures the time to the first part of the answer. */
export async function visit(site: Site): Promise<{ problem: string; ms: number }> {
  const start = performance.now();
  const problem = await openFront(site);
  return { problem, ms: performance.now() - start };
}
async function openFront(site: Site): Promise<string> {
  try {
    const response = await fetch(`${site.url}/`, {
      signal: AbortSignal.timeout(20_000),
      redirect: 'follow',
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; PressaMonitor)' },
    });
    await response.body?.cancel();
    return response.status < 400 || (response.status === 503 && site.status?.closed)
      ? ''
      : t('odpowiada błędem {status}', { status: response.status });
  } catch {
    return t('nie odpowiada');
  }
}
const TRIES = 2;
/** Looks at every site. Two failures in a row mean that it is down; one may be a moment of the network. */
export async function watch(): Promise<string> {
  const list = await sites();
  let down = 0;
  for (let start = 0; start < list.length; start += 10)
    await Promise.all(
      list.slice(start, start + 10).map(async (site) => {
        const { problem, ms } = await visit(site);
        await noteLook(site.id, problem, ms);
        if (!problem) {
          if (site.down_since) await endOutage(site.id, site.problem, site.down_since);
          if (site.down_since)
            await tell(
              t('Działa znowu: {name}', { name: site.name }),
              t('Przerwa trwała {minutes} min.', { minutes: Math.max(1, Math.round((Date.now() - Date.parse(site.down_since)) / 6e4)) }),
              site.url,
            );
          if (site.fails || site.down_since) await update('hub_sites', site.id, { fails: 0, down_since: null, problem: '' });
          return;
        }
        down++;
        const fails = site.fails + 1;
        await update('hub_sites', site.id, { fails, problem, ...(fails === TRIES ? { down_since: now() } : {}) });
        if (fails === TRIES) await beginOutage(site.id, problem);
        if (fails === TRIES) await tell(t('Nie działa: {name}', { name: site.name }), t('Witryna {problem}.', { problem }), site.url);
      }),
    );
  return `${list.length - down}/${list.length}`;
}
/** Reads the state of all sites and tells once about each new worry. */
export async function refreshAll(): Promise<string> {
  const list = await sites();
  let good = 0;
  for (let start = 0; start < list.length; start += 5)
    await Promise.all(
      list.slice(start, start + 5).map(async (site) => {
        try {
          // The certificate is read first, because it is seen also when the site itself does not answer the panel.
          const certificate = (await noteCertificate(site.id, site.url)) ?? undefined;
          const [had, has] = [daysLeft(site.certificate, Date.now() - 864e5), daysLeft(certificate)];
          // The number of days changes daily, so a certificate is told of when the time for worry begins and when it is over.
          if (has !== null && (had === null || (had >= 0 && has < 0)))
            await tell(
              t('Do sprawdzenia: {name}', { name: site.name }),
              `${worries({ ...site, status: null, certificate }).join(', ')}.`,
              site.url,
            );
          const status = await refresh(site, 'check');
          good++;
          const plain = { ...site, certificate: undefined };
          const [before, after] = [worries(plain), worries({ ...plain, status })];
          const fresh = after.filter((item) => !before.includes(item));
          if (fresh.length) await tell(t('Do sprawdzenia: {name}', { name: site.name }), `${fresh.join(', ')}.`, site.url);
        } catch (error) {
          console.error('[sites]', site.url, (error as Error).message);
        }
      }),
    );
  await pruneHealth();
  return `${good}/${list.length}`;
}
