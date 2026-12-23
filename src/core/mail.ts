import nodemailer from 'nodemailer';
import { all, count, get, insert, json, now, run, update } from './db.ts';
import { applyFilters } from './hooks.ts';
import { labels, t } from './i18n.ts';
import { dress } from './mail-look.ts';
import { isTest, option } from './options.ts';
import { demand } from './permissions.ts';

/** `private` marks a message that opens an account, such as a password link: its text is never stored. */
export interface Message { to: string; subject: string; html: string; text?: string; from?: string; replyTo?: string; private?: boolean; /** What it is about, when it is written to people who work on the site: `content`, `comments`, `system` or a plugin. Known by itself from a link to the panel. */ topic?: string; /** Goes by e-mail whatever the person has chosen, such as a test of the mail itself. */ direct?: boolean; /** Additional headers, such as the address for leaving a list. */ headers?: Record<string, string> }
export interface Transport { name: string; send: (message: Message) => Promise<void> }

const sendmail: Transport = {
  name: 'sendmail',
  send: async (message) => { await nodemailer.createTransport({ sendmail: true, newline: 'unix', path: '/usr/sbin/sendmail' }).sendMail(message); },
};

export type MailStatus = 'sent' | 'retry' | 'failed' | 'held' | 'sending';
export const MAIL_STATUS: Record<MailStatus, string> = labels({ sent: 'Wysłana', retry: 'Czeka na ponowienie', failed: 'Błąd', held: 'Zatrzymana', sending: 'W trakcie' });
export interface MailEntry { id: number; recipient: string; subject: string; status: MailStatus; error: string; body: string; attempts: number; next_at: string | null; created_at: string; updated_at: string }

/** Minutes before each next attempt after a passing problem of the server. */
const DELAYS = [5, 15, 60, 240];
const PASSING = /^(ECONN|ETIMEDOUT|ESOCKET|EDNS|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)/;
/** The server is out of reach or asked to come back later; a refused recipient or password will not change by itself. */
export const isPassing = (error: any): boolean => PASSING.test(String(error?.code ?? '')) || (Number(error?.responseCode) >= 400 && Number(error?.responseCode) < 500);
/** Moment of the next attempt, or null when the message has used them all. */
export const nextAttempt = (attempts: number, from = Date.now()): string | null => (DELAYS[attempts - 1] ? new Date(from + DELAYS[attempts - 1] * 6e4).toISOString() : null);

async function prepare(message: Message): Promise<Message> {
  const from = option('admin_email') ? `"${option('site_title').replace(/["\r\n]/g, '')}" <${option('admin_email')}>` : undefined;
  return applyFilters('mail', { from, text: message.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), ...message, subject: message.subject.replace(/[\r\n]+/g, ' ') });
}
/**
 * Why messages do not get through, or an empty string: the last two that came to an end within
 * three days failed, or keep being put off. One wrong address alone is no trouble of the site.
 */
export async function mailTrouble(): Promise<string> {
  const last = await all<MailEntry>("SELECT * FROM {mail_log} WHERE updated_at >= ? AND (status IN ('sent', 'failed') OR (status = 'retry' AND attempts >= 2)) ORDER BY updated_at DESC, id DESC LIMIT 2", new Date(Date.now() - 3 * 864e5).toISOString());
  return last.length && last.every((entry) => entry.status !== 'sent') && (last.length > 1 || last[0].status === 'retry') ? last[0].error || t('Nieznany błąd.') : '';
}
/** Address the site writes from, after the changes made by plugins. */
export const senderAddress = async (): Promise<string> => { const { from = '' } = await prepare({ to: '', subject: '', html: '' }); return (from.match(/<([^>]+)>/)?.[1] ?? from).trim(); };

/** A test copy writes only to people who have an account in it, so customers never hear from it. */
const isHeld = async (to: string): Promise<boolean> => process.env.PRESSA_DEMO === '1' || isTest() && !(await get('SELECT 1 AS found FROM {users} WHERE LOWER(email) = ?', to.toLowerCase()));

/**
 * Sends through the transport chosen by a plugin (SMTP), or the local sendmail when none is active.
 * Every message leaves a trace in the log. The answer is `held` when a test copy kept it back.
 */
export async function sendMail(message: Message): Promise<'sent' | 'held'> {
  demand('mail');
  const { private: secret, topic, direct, ...prepared } = await prepare(message);
  // Kept in the panel before anything can go wrong with the mail. A list that fails never stops a letter.
  const wanted = direct || secret || (!topic && !prepared.html.includes('/admin')) || (await import('./news.ts').then(({ noteNews }) => noteNews({ ...prepared, topic, private: secret })).catch((error) => { console.error('[news]', error.message); return true; }));
  if (!wanted) { void import('./push.ts').then(({ pushForMail }) => pushForMail(prepared)).catch((error) => console.error('[push]', error.message)); return 'sent'; }
  const id = await insert('mail_log', { recipient: prepared.to.slice(0, 190), subject: prepared.subject.slice(0, 480), status: 'sending', error: '', body: secret ? '' : JSON.stringify(prepared), attempts: 0, created_at: now(), updated_at: now() });
  // Links that open an account are never mentioned on a screen that can be locked.
  if (!secret) void import('./push.ts').then(({ pushForMail }) => pushForMail(prepared)).catch((error) => console.error('[push]', error.message));
  return attempt(id, prepared, 1, !secret);
}
async function attempt(id: number, message: Message, attempts: number, again: boolean): Promise<'sent' | 'held'> {
  if (await isHeld(message.to)) { await update('mail_log', id, { status: 'held', next_at: null, updated_at: now() }); return 'held'; }
  try {
    const transport = (await applyFilters('mail.transport', null)) ?? sendmail;
    // The log keeps the bare text, so a repeated message gets the look the site has then.
    await transport.send({ ...message, html: await dress(message.html) });
  } catch (error) {
    const next = again && isPassing(error) ? nextAttempt(attempts) : null;
    await update('mail_log', id, { status: next ? 'retry' : 'failed', error: String((error as Error)?.message ?? error).slice(0, 1000), attempts, next_at: next, updated_at: now() });
    throw error;
  }
  // The message is out. A failure to write that down must not send it for the second time.
  await update('mail_log', id, { status: 'sent', error: '', attempts, next_at: null, updated_at: now() }).catch((error) => console.error('[mail]', error));
  return 'sent';
}

/**
 * Sends one of many letters, such as a newsletter, without a trace in the log: whoever sends them
 * keeps count. Problems are thrown, and `isPassing` tells which of them are worth another attempt.
 */
export async function sendLetter(message: Message): Promise<'sent' | 'held'> {
  demand('mail');
  const prepared = await prepare(message);
  if (await isHeld(prepared.to)) return 'held';
  const transport = (await applyFilters('mail.transport', null)) ?? sendmail;
  await transport.send({ ...prepared, html: await dress(prepared.html) });
  return 'sent';
}

export const findMail = (id: number): Promise<MailEntry | undefined> => get<MailEntry>('SELECT * FROM {mail_log} WHERE id = ?', id);
export const mailContent = (entry: MailEntry): Message | null => json<Message | null>(entry.body, null);
export async function listMail(filter: { status?: string; search?: string; page?: number }, perPage = 50): Promise<{ items: MailEntry[]; pages: number }> {
  const like = `%${(filter.search ?? '').replace(/[%_!]/g, '!$&')}%`;
  const known = !!filter.status && Object.hasOwn(MAIL_STATUS, filter.status);
  const where = `(recipient LIKE ? ESCAPE '!' OR subject LIKE ? ESCAPE '!')${known ? ' AND status = ?' : ''}`;
  const params = [like, like, ...(known ? [filter.status!] : [])];
  return {
    items: await all<MailEntry>(`SELECT * FROM {mail_log} WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, perPage, ((filter.page ?? 1) - 1) * perPage),
    pages: Math.ceil((await count(`SELECT COUNT(*) FROM {mail_log} WHERE ${where}`, ...params)) / perPage),
  };
}

/** Takes a message for sending; false when another process has just taken it. */
const claim = async (entry: MailEntry): Promise<boolean> => (await run("UPDATE {mail_log} SET status = 'sending', updated_at = ? WHERE id = ? AND status = ? AND attempts = ?", now(), entry.id, entry.status, entry.attempts)).changes > 0;
/** Sends a message from the log once more, at the request of a person. */
export async function resendMail(id: number): Promise<'sent' | 'held'> {
  const entry = await findMail(id);
  const message = entry && mailContent(entry);
  if (!entry || !message) throw new Error('Treści tej wiadomości nie przechowujemy, więc nie można jej wysłać ponownie.');
  if (entry.status === 'sending' || !(await claim(entry))) throw new Error('Ta wiadomość jest właśnie wysyłana.');
  return attempt(id, message, 1, true);
}
/** Task: repeats messages that waited for the server, and gives up those left behind by a stopped process. */
export async function retryMail(): Promise<string> {
  await run("UPDATE {mail_log} SET status = 'failed', error = ? WHERE status = 'sending' AND updated_at < ?", t('Wysyłanie zostało przerwane.'), new Date(Date.now() - 36e5).toISOString());
  const due = await all<MailEntry>("SELECT * FROM {mail_log} WHERE status = 'retry' AND next_at <= ? ORDER BY id LIMIT 50", now());
  let sent = 0;
  for (const entry of due) {
    const message = mailContent(entry);
    if (message && (await claim(entry))) await attempt(entry.id, message, entry.attempts + 1, true).then((result) => { if (result === 'sent') sent++; }, () => undefined);
  }
  return due.length ? t('Wysłane: {sent} z {total}.', { sent, total: due.length }) : '';
}
/** Messages that still wait for sending stay, however old they are. */
export const pruneMail = async (): Promise<number> => (await run("DELETE FROM {mail_log} WHERE status IN ('sent', 'failed', 'held') AND created_at < ?", new Date(Date.now() - option('mail_log_days') * 864e5).toISOString())).changes;
