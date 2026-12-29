import { doAction } from '@/core/hooks';
import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option, setOption } from '@/core/options';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { daysIn, nextDay, report } from './report';
import { closeDays, dayOf, settingsOf } from './store';

const number = (value: number): string => value.toLocaleString(language());
/** Numbers of a stretch next to the one before, in a message that can be read without opening the panel. */
async function letter(
  to: string,
  title: string,
  span: { from: string; to: string },
  before: { from: string; to: string },
): Promise<string> {
  await closeDays();
  const [now, then] = [await report(span.from, span.to), await report(before.from, before.to)];
  return withLanguage(mainLanguage(), true, async () => {
    // Months differ in length, so they are compared by the day.
    const change = (a: number, b: number): string => {
      const [fresh, old] = [a / daysIn(span.from, span.to), b / daysIn(before.from, before.to)];
      return b ? ` (${fresh >= old ? '+' : ''}${Math.round(((fresh - old) / old) * 100)}%)` : '';
    };
    const list = (name: string, rows: { name: string; people: number }[]): string =>
      rows.length
        ? `<h2>${escapeHtml(name)}</h2><ol>${rows
            .slice(0, 5)
            .map((row) => `<li>${escapeHtml(row.name || t('Bezpośrednio lub nieznane'))}: ${number(row.people)}</li>`)
            .join('')}</ol>`
        : '';
    await sendMail({
      to,
      subject: title,
      html: `<p>${escapeHtml(t('Osoby'))}: <strong>${number(now.people)}</strong>${change(now.people, then.people)}<br>${escapeHtml(t('Odsłony'))}: <strong>${number(now.views)}</strong>${change(now.views, then.views)}</p>${list(t('Najczęściej czytane'), now.parts.page)}${list(t('Źródła'), now.parts.source)}${list(t('Cele'), now.parts.goal)}<p><a href="${siteUrl(`/admin/x/stats/stats?from=${span.from}&to=${span.to}`)}">${escapeHtml(t('Zobacz wszystko'))}</a></p>`,
    });
    return to;
  });
}
export function monthly(to: string): Promise<string> {
  const end = nextDay(`${dayOf().slice(0, 7)}-01`, -1);
  const from = `${end.slice(0, 7)}-01`;
  const last = nextDay(from, -1);
  const code = mainLanguage();
  const month = new Date(`${from}T12:00:00Z`).toLocaleDateString(code, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const title = t('Statystyki, {month}: {site}', { month, site: option('site_title') }, code);
  return letter(to, title, { from, to: end }, { from: `${last.slice(0, 7)}-01`, to: last });
}
/** The last seven whole days next to the seven before them. */
export function weekly(to: string): Promise<string> {
  const end = nextDay(dayOf(), -1);
  const from = nextDay(end, -6);
  const code = mainLanguage();
  const short = (day: string): string =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(code, { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const title = t('Statystyki, {from} do {to}: {site}', { from: short(from), to: short(end), site: option('site_title') }, code);
  return letter(to, title, { from, to: end }, { from: nextDay(from, -7), to: nextDay(from, -1) });
}

/** Below this many people a day chance alone halves the numbers. */
const LEAST = 20;
/**
 * Compares yesterday with the same day of the four weeks before. A shop is quiet on Sundays every
 * week, so a day is compared only with its own kind. The word goes once, until the numbers are back.
 */
export async function watchDrop(): Promise<number> {
  await closeDays();
  const settings = settingsOf();
  const day = nextDay(dayOf(), -1);
  const people = async (one: string): Promise<number> => (await report(one, one)).people;
  const [now, before] = [await people(day), await Promise.all([7, 14, 21, 28].map((back) => people(nextDay(day, -back))))];
  // The middle of the four days, so one unusual day changes nothing.
  const sorted = [...before].sort((a, b) => a - b);
  const usual = (sorted[1] + sorted[2]) / 2;
  if (usual < LEAST) return 0;
  const drop = Math.round((1 - now / usual) * 100);
  const told = option<string>('stats_alarm', '');
  if (drop < Math.min(95, Math.max(10, Number(settings.drop_by) || 50))) {
    if (told) await setOption('stats_alarm', '');
    return drop;
  }
  if (told) return drop;
  await setOption('stats_alarm', day);
  const say = (text: string, values = {}): string => t(text, values, mainLanguage());
  const title = say('Odwiedziny spadły o {percent}%', { percent: drop });
  const text = say(
    'Wczoraj było osób: {now}. Zwykle w ten dzień tygodnia: {usual}. Sprawdź, czy strona się otwiera i czy nic nie znikło z wyszukiwarki.',
    {
      now,
      usual: Math.round(usual),
    },
  );
  const url = siteUrl(`/admin/x/stats/stats?from=${nextDay(day, -28)}&to=${day}`);
  const to = settings.drop_to || option('admin_email');
  if (to)
    await sendMail({
      to,
      subject: `${title}: ${option('site_title')}`,
      html: `<p>${escapeHtml(text)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(say('Zobacz wszystko'))}</a></p>`,
    }).catch((error) => console.error('[stats]', error.message));
  await doAction('site:alarm', { source: 'stats', title, text, url });
  return drop;
}
