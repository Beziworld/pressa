import { all, count, get, insert, json, now, run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { isLanguage, mainLanguage, t, withLanguage } from '@/core/i18n';
import { isWaiting } from '@/core/mail';
import { option } from '@/core/options';
import { plainPage } from '@/core/plain-page';
import type { Plugin, PluginApi } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { escapeHtml } from '@/core/util';

/** Letters of a plugin to many people, sent in portions so that a server of mail takes them all. */
export interface Mailing<A = Record<string, unknown>> {
  id: number;
  subject: string;
  words: string;
  audience: A;
  status: 'sending' | 'done' | 'stopped';
  created_at: string;
}
/** The tables a plugin names among its own to use the queue. */
export const LETTER_TABLES: NonNullable<Plugin['tables']> = {
  mailings: { columns: { subject: 'text', words: 'long', audience: 'long', status: 'text', created_at: 'date' }, index: ['status'] },
  letters: { columns: { mailing_id: 'int', email: 'text', status: 'text', tries: 'int', sent_at: 'date' }, index: ['mailing_id', 'email'] },
};
/** Paragraphs of plain text, with addresses turned into links. */
export const wordsHtml = (words: string): string =>
  words
    .trim()
    .split(/\n{2,}/)
    .map(
      (part) =>
        `<p>${escapeHtml(part)
          .replace(/\n/g, '<br>')
          .replace(/https:\/\/[^\s<]+[^\s<.,;:!?)]/g, '<a href="$&">$&</a>')}</p>`,
    )
    .join('');

/**
 * The address behind the link under every letter. Programs that check links in letters open them,
 * so nothing changes before the button is pressed; programs of mail press it by themselves with a
 * request of their own, which is why it may come from another server.
 */
export function addQuietRoute(
  api: PluginApi,
  emailOf: (mark: string) => string,
  quiet: (email: string) => Promise<void>,
  { text, notice, button }: { text: string; notice: string; button: string },
): void {
  api.addRoute(
    'quiet',
    async ({ request, url }) => {
      const [email, code] = [emailOf(url.searchParams.get('of') ?? ''), url.searchParams.get('language') ?? ''];
      if (!email) return errorResponse(404, { request });
      if (request.method === 'POST') await quiet(email);
      return withLanguage(isLanguage(code) ? code : mainLanguage(), true, () =>
        request.method === 'POST'
          ? plainPage(t('Nie napiszemy więcej'), `<p>${escapeHtml(t(notice))}</p>`)
          : plainPage(
              t('Nie chcesz więcej wiadomości?'),
              `<form method="post"><p>${escapeHtml(t(text))}</p><button>${escapeHtml(t(button))}</button></form>`,
            ),
      );
    },
    { foreign: true },
  );
}
/** The table of what was sent, with a button that stops what is still going out. */
export function mailingsHtml(list: (Mailing<any> & { sent: number; all: number; failed: number })[]): string {
  const look = {
    sending: ['pending', t('Wysyłamy')],
    done: ['ok', t('Wysłana')],
    stopped: ['off', t('Zatrzymana')],
  };
  return list.length
    ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Wiadomość')}</th><th>${t('Stan')}</th><th>${t('Wysłano')}</th><th></th></tr></thead><tbody>${list
        .map(
          (one) =>
            `<tr><td>${escapeHtml(one.subject)}<br><small class="muted">${escapeHtml(formatDate(one.created_at, { dateStyle: 'medium' }))}</small></td><td><span class="status ${look[one.status][0]}">${look[one.status][1]}</span></td><td class="num">${one.sent} / ${one.all}${one.failed ? `<br><small>${escapeHtml(t('Nie doszło: {count}', { count: one.failed }))}</small>` : ''}</td><td class="actions">${one.status === 'sending' ? `<form method="post"><input type="hidden" name="id" value="${one.id}"><button class="plain danger" name="_action" value="stop">${t('Zatrzymaj')}</button></form>` : ''}</td></tr>`,
        )
        .join('')}</tbody></table></div>`
    : '';
}

export interface LetterQueue<A> {
  start: (subject: string, words: string, audience: A, people: string[]) => Promise<number>;
  send: (most?: number) => Promise<number>;
  stop: (id: number) => Promise<void>;
  /** Letters that wait for this person are not sent. */ leave: (email: string) => Promise<void>;
  list: () => Promise<(Mailing<A> & { sent: number; all: number; failed: number })[]>;
  /** Removes an address everywhere, or addresses of letters sent more than a year ago. */ forget: (email?: string) => Promise<void>;
}
export function letterQueue<A>(
  plugin: string,
  write: (mailing: Mailing<A>, email: string) => Promise<void>,
  allowed: (mailing: Mailing<A>, email: string) => Promise<boolean>,
): LetterQueue<A> {
  const [MAILINGS, LETTERS] = [`{x_${plugin.replace(/-/g, '_')}_mailings}`, `{x_${plugin.replace(/-/g, '_')}_letters}`];
  const read = (row: any): Mailing<A> => ({ ...row, id: Number(row.id), audience: json(row.audience, {}) });
  return {
    start: async (subject, words, audience, people) => {
      if (!subject || !words) throw new Error('Wpisz temat i treść.');
      const id = await insert(MAILINGS.slice(1, -1), {
        subject,
        words,
        audience: JSON.stringify(audience),
        status: 'sending',
        created_at: now(),
      });
      for (const email of people) await insert(LETTERS.slice(1, -1), { mailing_id: id, email, status: 'waiting', tries: 0, sent_at: null });
      return people.length;
    },
    send: async (most = 60) => {
      let sent = 0;
      // Letters planned before the copy that was restored may have gone out after it was made.
      const restored = option('restored_at', '');
      if (restored)
        await run(
          `UPDATE ${LETTERS} SET status = 'failed' WHERE status IN ('waiting', 'sending') AND mailing_id IN (SELECT id FROM ${MAILINGS} WHERE created_at < ?)`,
          restored,
        );
      const mailings = new Map<number, Mailing<A>>();
      for (const row of await all<{ id: number; mailing_id: number; email: string; tries: number }>(
        `SELECT l.id, l.mailing_id, l.email, l.tries FROM ${LETTERS} l JOIN ${MAILINGS} m ON m.id = l.mailing_id WHERE l.status = 'waiting' AND m.status = 'sending' ORDER BY l.id LIMIT ?`,
        most,
      )) {
        const of = Number(row.mailing_id);
        if (!mailings.has(of)) mailings.set(of, read(await get(`SELECT * FROM ${MAILINGS} WHERE id = ?`, of)));
        const mailing = mailings.get(of)!;
        if (
          !(await run(`UPDATE ${LETTERS} SET status = 'sending', sent_at = ? WHERE id = ? AND status = 'waiting'`, now(), row.id)).changes
        )
          continue;
        // Much may have changed since the letter was planned, so the right to write is asked about again.
        if (!(await allowed(mailing, row.email))) {
          await run(`UPDATE ${LETTERS} SET status = 'left' WHERE id = ?`, row.id);
          continue;
        }
        try {
          await write(mailing, row.email);
          await run(`UPDATE ${LETTERS} SET status = 'sent', sent_at = ? WHERE id = ?`, now(), row.id);
          sent++;
        } catch (error) {
          console.error(`[${plugin}]`, (error as Error).message);
          // The log of messages sends it again by itself. The others wait for a server that answers.
          if (isWaiting(error)) {
            await run(`UPDATE ${LETTERS} SET status = 'sent', sent_at = ? WHERE id = ?`, now(), row.id);
            sent++;
            break;
          }
          const tries = Number(row.tries) + 1;
          await run(`UPDATE ${LETTERS} SET status = ?, tries = ? WHERE id = ?`, tries > 2 ? 'failed' : 'waiting', tries, row.id);
          break;
        }
      }
      // A letter that was being sent when the server stopped may have gone out, so it is not sent for the second time.
      await run(
        `UPDATE ${LETTERS} SET status = 'failed' WHERE status = 'sending' AND sent_at < ?`,
        new Date(Date.now() - 36e5).toISOString(),
      );
      for (const { id } of await all<{ id: number }>(`SELECT id FROM ${MAILINGS} WHERE status = 'sending'`))
        if (!(await get(`SELECT 1 AS found FROM ${LETTERS} WHERE mailing_id = ? AND status IN ('waiting', 'sending') LIMIT 1`, id)))
          await run(`UPDATE ${MAILINGS} SET status = 'done' WHERE id = ?`, id);
      return sent;
    },
    stop: async (id) => {
      await run(`UPDATE ${MAILINGS} SET status = 'stopped' WHERE id = ? AND status = 'sending'`, id);
    },
    leave: async (email) => {
      await run(`UPDATE ${LETTERS} SET status = 'left' WHERE email = ? AND status = 'waiting'`, email);
    },
    list: async () =>
      Promise.all(
        (await all(`SELECT * FROM ${MAILINGS} ORDER BY id DESC LIMIT 50`)).map(async (row) => {
          const of = (more: string): Promise<number> => count(`SELECT COUNT(*) FROM ${LETTERS} WHERE mailing_id = ? ${more}`, row.id);
          return { ...read(row), sent: await of("AND status = 'sent'"), failed: await of("AND status = 'failed'"), all: await of('') };
        }),
      ),
    forget: async (email) => {
      if (email) await run(`UPDATE ${LETTERS} SET email = '' WHERE email = ?`, email);
      else
        await run(`UPDATE ${LETTERS} SET email = '' WHERE email <> '' AND sent_at < ?`, new Date(Date.now() - 365 * 864e5).toISOString());
    },
  };
}
