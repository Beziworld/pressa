import { all, get, json, run } from '@/core/db';
import { mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { letterQueue, wordsHtml, type Mailing } from '../shared/letters';
import { findGift, markOf, settingsOf } from './model';

/** Letters to donors. Only people who agreed to them get any, and every letter has a link that takes the agreement back. */
export interface Audience {
  /** One collection; 0 means all of them. */ post: number;
  since: string;
  regular: boolean;
}
const AGREED = '%"contact":true%';
/** People who agreed, each once. */
export async function peopleFor({ post, since, regular }: Audience): Promise<string[]> {
  const rows = await all<{ email: string }>(
    `SELECT DISTINCT g.email FROM {gv_gifts} g WHERE g.status = 'paid' AND g.kind = 'gift' AND g.email <> '' ${post ? 'AND g.post_id = ?' : ''} ${since ? 'AND g.paid_on >= ?' : ''} ${regular ? "AND EXISTS (SELECT 1 FROM {gv_plans} p WHERE p.email = g.email AND p.status = 'active')" : ''} AND EXISTS (SELECT 1 FROM {gv_gifts} a WHERE a.email = g.email AND a.status = 'paid' AND a.data LIKE ?) ORDER BY g.email`,
    ...(post ? [post] : []),
    ...(since ? [since] : []),
    AGREED,
  );
  return rows.map((row) => row.email);
}
export const leaveUrl = (email: string, language: string): string =>
  siteUrl(`/pressa/giving/quiet?of=${encodeURIComponent(markOf('quiet', email))}&language=${language}`);
async function write(mailing: Pick<Mailing, 'subject' | 'words'>, email: string): Promise<void> {
  const last = await get('SELECT id FROM {gv_gifts} WHERE email = ? ORDER BY id DESC', email);
  const gift = last ? await findGift(last.id) : null;
  const code = gift?.data.language || mainLanguage();
  const leave = leaveUrl(email, code);
  await withLanguage(code, true, () =>
    sendMail({
      to: email,
      subject: t(mailing.subject),
      html: `${wordsHtml(t(mailing.words))}<p><small>${escapeHtml(t('Piszemy do Ciebie, bo zgadzasz się na wiadomości od: {name}.', { name: settingsOf().name || new URL(siteUrl('/')).host }))} <a href="${escapeHtml(leave)}">${escapeHtml(t('Nie chcę więcej wiadomości'))}</a></small></p>`,
      headers: { 'List-Unsubscribe': `<${leave}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', Precedence: 'bulk' },
    }),
  );
}
export const letters = letterQueue<Audience>(
  'giving',
  write,
  async (_, email) => !!(await get("SELECT 1 AS found FROM {gv_gifts} WHERE email = ? AND status = 'paid' AND data LIKE ?", email, AGREED)),
);
export async function startMailing(subject: string, words: string, audience: Audience): Promise<number> {
  const people = await peopleFor(audience);
  if (!people.length) throw new Error('Nikt z tych darczyńców nie zgodził się na wiadomości.');
  return letters.start(subject, words, audience, people);
}
export const sendTest = (subject: string, words: string, to: string): Promise<void> => write({ subject, words }, to);
/** Takes the agreement back from every gift of a person. */
export async function quiet(email: string): Promise<void> {
  for (const row of await all('SELECT id, data FROM {gv_gifts} WHERE email = ? AND data LIKE ?', email, AGREED))
    await run('UPDATE {gv_gifts} SET data = ? WHERE id = ?', JSON.stringify({ ...json(row.data, {}), contact: false }), row.id);
  await letters.leave(email);
}
