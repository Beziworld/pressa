import { randomBytes } from 'node:crypto';
import { all, count, get, now } from '@/core/db';
import { secret } from '@/core/fields';
import { mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { answerByMail } from '@/core/notes';
import { option, setOption } from '@/core/options';
import { sign, siteUrl } from '@/core/render';
import { guess } from '@/core/spam';
import { can, findUser } from '@/core/users';
import { escapeHtml } from '@/core/util';
import {
  addEntry,
  currentTicket,
  dropKept,
  EXTRA,
  findTicket,
  idFromTag,
  keepFile,
  markOf,
  noteExtra,
  openTicket,
  settingsOf,
  tagOf,
  type Kept,
  type Ticket,
} from './model';

/** Line above which a customer answers. Everything under it is an old message. */
const LINE = '--- ✂ ---';
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
let pathOf: () => Promise<string> = async () => '/';
export const usePath = (path: typeof pathOf): void => {
  pathOf = path;
};
export const ticketUrl = async (ticket: Pick<Ticket, 'id'>): Promise<string> =>
  `${siteUrl(await pathOf())}?ticket=${markOf(ticket.id)}#support`;
const host = (): string => new URL(siteUrl('/')).hostname;
/** Names of our own letters say which request they belong to, so an answer finds its place also without the sign in the subject. */
const ownId = (ticket: number): string =>
  `<ticket-${ticket}-${sign(`ticket-id:${ticket}`).slice(0, 16)}-${randomBytes(6).toString('hex')}@${host()}>`;
const fromOwnId = (text: string): number => {
  for (const [, id, mark] of text.matchAll(/<ticket-(\d{1,9})-([\w-]{16})-[0-9a-f]{12}@/g))
    if (sign(`ticket-id:${id}`).slice(0, 16) === mark) return Number(id);
  return 0;
};
export const htmlOf = (text: string): string =>
  escapeHtml(text)
    .replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}" rel="nofollow noopener">${url}</a>`)
    .replace(/\n/g, '<br>');

async function letter(ticket: Ticket, to: string, subject: string, html: string): Promise<void> {
  const box = String(settingsOf().mailbox ?? '').trim();
  const headers = { 'Message-ID': ownId(ticket.id), 'Auto-Submitted': 'auto-generated' };
  await sendMail({
    to,
    subject: `${subject} ${tagOf(ticket.id)}`,
    html: `${box ? `<p>${LINE}<br><small>${escapeHtml(t('Odpowiedz nad tą linią albo na stronie zgłoszenia.'))}</small></p>` : ''}${html}`,
    ...(box ? { replyTo: box } : {}),
    headers,
  }).catch((error) => console.error('[support]', error.message));
}
const link = (url: string, text: string): string => `<p><a href="${escapeHtml(url)}">${escapeHtml(text)}</a></p>`;
export async function tellOpened(ticket: Ticket): Promise<void> {
  if (ticket.status === 'spam') return;
  await withLanguage(ticket.language || mainLanguage(), true, async () =>
    letter(
      ticket,
      ticket.email,
      t('Mamy Twoje zgłoszenie: {subject}', { subject: ticket.subject }),
      `<p>${escapeHtml(t('Dziękujemy. Zgłoszenie ma numer {number}. Odpowiemy na ten adres.', { number: ticket.id }))}</p>${link(await ticketUrl(ticket), t('Zobacz zgłoszenie'))}`,
    ),
  );
  await tellStaff(ticket, t('Nowe zgłoszenie: {subject}', { subject: ticket.subject }, mainLanguage()));
}
/** One letter about everything that has just been given to a person. */
export async function tellGiven(userId: number, tickets: Ticket[]): Promise<void> {
  const keeper = await findUser(userId);
  if (!keeper?.email || !tickets.length) return;
  const say = (text: string, values = {}): string => t(text, values, mainLanguage());
  await sendMail({
    to: keeper.email,
    subject:
      tickets.length === 1
        ? say('Zgłoszenie dla Ciebie: {subject}', { subject: tickets[0].subject })
        : say('Zgłoszenia dla Ciebie: {count}', { count: tickets.length }),
    html: `<ul>${tickets.map((ticket) => `<li><a href="${siteUrl(`/admin/x/support/tickets?id=${ticket.id}`)}">#${ticket.id} ${escapeHtml(ticket.subject)}</a></li>`).join('')}</ul>`,
  }).catch((error) => console.error('[support]', error.message));
}
/** Says that something waits among held requests, once for each of them. Returns how many are new. */
export async function tellHeld(): Promise<number> {
  const last = option<number>('support_held', 0);
  const row = await get<{ n: number; top: number | null }>(
    "SELECT COUNT(*) AS n, MAX(id) AS top FROM {hd_tickets} WHERE status = 'spam' AND id > ? AND created_at > ?",
    last,
    new Date(Date.now() - 2 * 864e5).toISOString(),
  );
  const waiting = Number(row?.n ?? 0);
  if (!waiting) return 0;
  await setOption('support_held', Number(row!.top));
  const to = settingsOf().notify || option('admin_email');
  const say = (text: string): string => t(text, { count: waiting }, mainLanguage());
  if (to)
    await sendMail({
      to,
      subject: say('Zgłoszenia zatrzymane jako spam: {count}'),
      html: `<p>${escapeHtml(say('Sprawdź, czy nie ma wśród nich prawdziwych. Po 30 dniach znikną.'))}</p>${link(siteUrl('/admin/x/support/tickets?status=spam'), say('Otwórz w panelu'))}`,
    }).catch((error) => console.error('[support]', error.message));
  return waiting;
}
/** Reminds of requests whose time for an answer has passed, once for each. */
export async function tellLate(): Promise<number> {
  const late = await all<Ticket>(
    `SELECT k.* FROM {hd_tickets} k ${EXTRA} WHERE k.status IN ('new', 'open') AND x.due_at < ? AND x.warned = 0 ORDER BY k.id LIMIT 50`,
    now(),
  );
  for (const ticket of late) {
    await noteExtra(ticket.id, { warned: 1 });
    await tellStaff(ticket, t('Minął termin odpowiedzi: {subject}', { subject: ticket.subject }, mainLanguage()));
  }
  return late.length;
}
export async function tellStaff(ticket: Ticket, subject: string): Promise<void> {
  const keeper = ticket.assignee_id ? await findUser(ticket.assignee_id) : null;
  const to = keeper?.email || settingsOf().notify || option('admin_email');
  if (to)
    await sendMail({
      to,
      subject: `${subject} #${ticket.id}`,
      html: `<p>${escapeHtml(ticket.name)}, ${escapeHtml(ticket.email)}</p>${link(siteUrl(`/admin/x/support/tickets?id=${ticket.id}`), t('Otwórz w panelu', {}, mainLanguage()))}`,
    }).catch((error) => console.error('[support]', error.message));
}
export async function tellAnswer(ticket: Ticket, text: string, author: string, files: Kept[], closed = false): Promise<void> {
  await withLanguage(ticket.language || mainLanguage(), true, async () =>
    letter(
      ticket,
      ticket.email,
      `Re: ${ticket.subject}`,
      `<p>${htmlOf(text)}</p><p>${escapeHtml(author)}</p>${files.length ? `<p>${escapeHtml(t('Załączniki są na stronie zgłoszenia: {count}.', { count: files.length }))}</p>` : ''}${link(await ticketUrl(ticket), closed && settingsOf().ask_rating ? t('Oceń naszą pomoc') : t('Zobacz zgłoszenie'))}`,
    ),
  );
}

/* Letters that come in */
export interface Incoming {
  from: { address: string; name: string };
  subject: string;
  text: string;
  html?: string;
  id: string;
  /** Letters this one answers. */ references: string;
  headers: Record<string, string>;
  files: { name: string; bytes: Buffer }[];
}
/** What a person has written now, without the letter it answers and without a signature. */
export function freshText(text: string): string {
  let body = text.replace(/\r\n/g, '\n');
  const cut = body.indexOf(LINE);
  if (cut >= 0) body = body.slice(0, cut);
  const lines = body.split('\n');
  const start = lines.findIndex((line, index) => {
    const pair = `${line} ${lines[index + 1] ?? ''}`.trim();
    return (
      /^-{2,}\s*(original message|oryginalna wiadomość|wiadomość oryginalna|ursprüngliche nachricht|forwarded message|przekazana wiadomość)/i.test(
        line.trim(),
      ) ||
      /^(on|w dniu|dnia|am|il|le|el)\b.{6,200}(wrote|napisał(\(a\)|a)?|pisze|schrieb|ha scritto|a écrit|escribió)(\s+[^:]{1,80})?\s*:\s*$/i.test(
        line.trim(),
      ) ||
      (/^(on|w dniu|am|dnia)\b/i.test(line.trim()) &&
        /^.{10,300}(wrote|napisał(\(a\)|a)?|pisze|schrieb)\s*:\s*>?.*$/i.test(pair) &&
        /@|\d{4}/.test(pair)) ||
      (/^(from|od|von):\s.+/i.test(line.trim()) && /^(sent|wysłano|date|data|gesendet|to|do|an):/i.test((lines[index + 1] ?? '').trim())) ||
      /^_{20,}$/.test(line.trim())
    );
  });
  const kept = start > 0 ? lines.slice(0, start) : lines;
  while (kept.length && (/^\s*>/.test(kept.at(-1)!) || !kept.at(-1)!.trim())) kept.pop();
  const signature = kept.findIndex((line) => /^-- ?$/.test(line));
  return (signature > 0 ? kept.slice(0, signature) : kept).join('\n').trim();
}
/** Letters written by programs. Answering them would start a talk of two machines without an end. */
export function isAutomatic({ headers, from }: Pick<Incoming, 'headers' | 'from'>): boolean {
  const read = (name: string): string => (headers[name] ?? '').toLowerCase();
  return (
    (!!read('auto-submitted') && read('auto-submitted') !== 'no') ||
    /bulk|junk|list|auto_reply/.test(read('precedence')) ||
    !!read('x-autoreply') ||
    !!read('x-autorespond') ||
    !!read('list-id') ||
    read('return-path').trim() === '<>' ||
    /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/i.test(from.address)
  );
}
const A_DAY = 20;
export type Outcome = 'opened' | 'added' | 'note' | 'spam' | 'ignored' | 'known';
/** Turns a letter into a request or into the next message of one. */
export async function receive(mail: Incoming): Promise<Outcome> {
  const address = mail.from.address.trim().toLowerCase();
  const box = String(settingsOf().mailbox ?? '')
    .trim()
    .toLowerCase();
  if (!EMAIL.test(address) || address === box || isAutomatic(mail)) return 'ignored';
  const outside = mail.id.trim().slice(0, 180) || null;
  if (outside && (await get('SELECT 1 AS found FROM {hd_messages} WHERE outside_id = ?', outside))) return 'known';
  const text = freshText(mail.text) || t('(wiadomość bez treści)', {}, mainLanguage());
  if (await answerByMail({ from: address, references: mail.references, text })) return 'added';
  const files = (await Promise.all(mail.files.slice(0, 10).map((file) => keepFile(file.name, file.bytes)))).filter(
    (file): file is Kept => !!file,
  );
  const ticket = await currentTicket(await findTicket(idFromTag(mail.subject) || fromOwnId(mail.references)));
  const name = (mail.from.name || address.split('@')[0]).slice(0, 190);
  if (ticket) {
    const user = await get('SELECT id FROM {users} WHERE LOWER(email) = ?', address);
    const account = user ? await findUser(user.id) : null;
    // The sender of a letter is easy to forge, so a letter never speaks to a customer in the name of the staff.
    if (address !== ticket.email.toLowerCase()) {
      await addEntry(ticket, {
        kind: can(account ?? null, 'support') ? 'note' : 'customer',
        author: `${name} (${address})`,
        text,
        files,
        outside,
      });
      await tellStaff(
        (await findTicket(ticket.id))!,
        t('Wiadomość od innej osoby: {subject}', { subject: ticket.subject }, mainLanguage()),
      );
      return can(account ?? null, 'support') ? 'note' : 'added';
    }
    await addEntry(ticket, { kind: 'customer', author: ticket.name, text, files, outside });
    if (ticket.status !== 'spam')
      await tellStaff((await findTicket(ticket.id))!, t('Odpowiedź klienta: {subject}', { subject: ticket.subject }, mainLanguage()));
    return 'added';
  }
  if (
    (await count(
      'SELECT COUNT(*) FROM {hd_tickets} WHERE email = ? AND created_at > ?',
      address,
      new Date(Date.now() - 864e5).toISOString(),
    )) >= A_DAY
  ) {
    dropKept(files);
    return 'ignored';
  }
  const chance = await guess({ author: name, email: address, text: `${mail.subject}\n${text}` });
  const learned = (chance ?? 0) > 0.9;
  const spam = learned || /^yes/i.test(mail.headers['x-spam-flag'] ?? '') || /^yes/i.test(mail.headers['x-spam-status'] ?? '');
  const { ticket: made, fresh } = await openTicket({
    key: `mail:${outside ?? randomBytes(12).toString('hex')}`.slice(0, 80),
    subject: mail.subject.replace(/^(\s*(re|fwd?|odp|pd|aw|wg)\s*:)+/i, '').trim() || t('Bez tematu', {}, mainLanguage()),
    name,
    email: address,
    language: mainLanguage(),
    origin: 'mail',
    spam,
    reasons: [learned ? 'learned' : t('Serwer pocztowy oznaczył ją jako spam', {}, mainLanguage())],
    text,
    files,
    outside,
  });
  if (fresh) await tellOpened(made);
  return spam ? 'spam' : 'opened';
}
/** Reads a whole letter as it travels through the network. */
export async function parseLetter(source: Uint8Array): Promise<Incoming> {
  const { default: PostalMime } = await import('postal-mime');
  const mail = await PostalMime.parse(source, { attachmentEncoding: 'arraybuffer' });
  const headers = Object.fromEntries(mail.headers.map((header) => [header.key.toLowerCase(), header.value]));
  const from = mail.from as { address?: string; name?: string } | undefined;
  const plain = (html: string): string =>
    html
      .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/<blockquote\b[\s\S]*<\/blockquote>/gi, '')
      .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Math.min(0x10ffff, Number(code))))
      .replace(/&amp;/g, '&')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  return {
    from: { address: from?.address ?? '', name: from?.name ?? '' },
    subject: (mail.subject ?? '').replace(/\s+/g, ' ').slice(0, 300),
    text: mail.text?.trim() ? mail.text : plain(mail.html ?? ''),
    id: mail.messageId ?? '',
    references: `${mail.inReplyTo ?? ''} ${mail.references ?? ''}`,
    headers,
    files: mail.attachments
      .filter((file) => file.filename && !file.related)
      .map((file) => ({ name: file.filename!, bytes: Buffer.from(file.content as ArrayBuffer) })),
  };
}
export const hasMailbox = (): boolean => {
  const { imap_host, imap_user, imap_pass } = settingsOf();
  return !!(imap_host && imap_user && imap_pass);
};
/** Brings unread letters. Each is marked as read only after it has been dealt with, so a break in the middle loses nothing. */
export async function readMailbox(limit = 50): Promise<Record<Outcome, number>> {
  const { imap_host, imap_port, imap_user, imap_pass, imap_folder } = settingsOf();
  const { ImapFlow } = await import('imapflow');
  const port = Number(imap_port) || 993;
  const client = new ImapFlow({
    host: String(imap_host),
    port,
    secure: port === 993,
    ...(port === 993 || process.env.VITEST || process.env.PRESSA_TEST_IMAP ? {} : { doSTARTTLS: true }),
    auth: { user: String(imap_user), pass: secret(imap_pass) },
    logger: false,
    connectionTimeout: 20_000,
    socketTimeout: 60_000,
  });
  client.on('error', () => undefined);
  const done: Record<Outcome, number> = { opened: 0, added: 0, note: 0, spam: 0, ignored: 0, known: 0 };
  await client.connect();
  try {
    const lock = await client.getMailboxLock(String(imap_folder || 'INBOX'));
    try {
      const found = (await client.search({ seen: false }, { uid: true })) || [];
      for (const uid of found.slice(0, limit)) {
        const info = await client.fetchOne(String(uid), { size: true }, { uid: true });
        const letter_ =
          info && Number(info.size) < 25 * 1048576 ? await client.fetchOne(String(uid), { source: true }, { uid: true }) : null;
        // A letter that cannot be read must not stop those behind it.
        if (letter_ && letter_.source)
          try {
            done[await receive(await parseLetter(letter_.source))]++;
          } catch (error) {
            if ('code' in (error as object)) throw error;
            console.error('[support]', (error as Error).message);
          }
        else done.ignored++;
        await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
  return done;
}
