import { isGuard, listBackups } from './archive.ts';
import { count } from './db.ts';
import { applyFilters } from './hooks.ts';
import { language, mainLanguage, t, withLanguage } from './i18n.ts';
import { fileReport, isTampered } from './integrity.ts';
import { sendMail } from './mail.ts';
import { option, setOption, siteAddress } from './options.ts';
import { availableUpdate, VERSION } from './updates.ts';
import { escapeHtml } from './util.ts';

/** One line of the report for the owner of a site. `good` tells whether it is as it should be. */
export interface ReportRow {
  group: string;
  label: string;
  value: string;
  good?: boolean;
}
export interface Period {
  from: string;
  to: string;
}
const zone = (): string => option('timezone');
/** The last whole month, or the one written as `2026-12`. */
export function periodOf(month = ''): Period {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: zone() });
  const [year, number] = (
    /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)
      ? month
      : new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7)
  )
    .split('-')
    .map(Number);
  return {
    from: new Date(Date.UTC(year, number - 1, 1)).toISOString().slice(0, 10),
    to: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10),
  };
}
/** What happened on the site in a month, in words that a customer of an agency understands. */
export async function clientReport({ from, to }: Period): Promise<ReportRow[]> {
  const [start, end] = [`${from}T00:00:00.000Z`, `${to}T23:59:59.999Z`];
  const number = (value: number): string => value.toLocaleString(language());
  const [care, content] = [t('Opieka'), t('Treść')];
  const backups = listBackups().filter((item) => !isGuard(item.name) && item.created >= start && item.created <= end);
  const before = option<{ version: string } | null>('report_state', null);
  const rows: ReportRow[] = [
    {
      group: care,
      label: t('Wersja Pressy'),
      value: before && before.version !== VERSION ? t('{old}, teraz {now}', { old: before.version, now: VERSION }) : VERSION,
      good: !availableUpdate(),
    },
    { group: care, label: t('Kopie zapasowe w tym miesiącu'), value: number(backups.length), good: backups.length > 0 },
    {
      group: care,
      label: t('Pliki aplikacji'),
      value: isTampered(fileReport()) ? t('wymagają sprawdzenia') : t('bez zmian'),
      good: !isTampered(fileReport()),
    },
    {
      group: content,
      label: t('Opublikowane treści'),
      value: number(
        await count(
          "SELECT COUNT(*) FROM {posts} WHERE status = 'publish' AND type IN ('post', 'page') AND published_at >= ? AND published_at <= ?",
          start,
          end,
        ),
      ),
    },
    {
      group: content,
      label: t('Komentarze'),
      value: number(
        await count("SELECT COUNT(*) FROM {comments} WHERE status = 'approved' AND created_at >= ? AND created_at <= ?", start, end),
      ),
    },
  ];
  return applyFilters('report.rows', rows, { from, to });
}
export const monthName = (period: Period): string =>
  new Date(`${period.from}T12:00:00Z`).toLocaleDateString(language(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
export function reportHtml(rows: ReportRow[]): string {
  return [...new Set(rows.map((row) => row.group))]
    .map(
      (group) =>
        `<h2>${escapeHtml(group)}</h2><table width="100%" cellpadding="8" style="border-collapse:collapse">${rows
          .filter((row) => row.group === group)
          .map(
            (row) =>
              `<tr><td style="border-bottom:1px solid #ddd">${escapeHtml(row.label)}</td><td align="right" style="border-bottom:1px solid #ddd">${row.good === undefined ? '' : `${row.good ? '✓' : '!'} `}<strong>${escapeHtml(row.value)}</strong></td></tr>`,
          )
          .join('')}</table>`,
    )
    .join('');
}
export const reportAddresses = (): string[] =>
  String(option('report_to', ''))
    .split(/[\s,;]+/)
    .filter((address) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address))
    .slice(0, 20);
/** Sends the report of the last month to the addresses from the settings. */
export async function sendClientReport(): Promise<number> {
  const people = reportAddresses();
  if (!people.length) return 0;
  await withLanguage(mainLanguage(), true, async () => {
    const period = periodOf();
    const html = `${option('report_text', '') ? `<p>${escapeHtml(option('report_text', '')).replace(/\n/g, '<br>')}</p>` : ''}${reportHtml(await clientReport(period))}<p><a href="${siteAddress()}">${escapeHtml(option('site_title'))}</a></p>`;
    for (const to of people)
      await sendMail({
        to,
        subject: t('Raport o stronie, {month}: {site}', { month: monthName(period), site: option('site_title') }),
        html,
      });
  });
  await setOption('report_state', { version: VERSION });
  return people.length;
}
