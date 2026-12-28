import { createHash, createHmac } from 'node:crypto';
import { effort, isBlocked, judge, visitorKey } from './antispam.ts';
import { all, count, get, insert, now, run } from './db.ts';
import { secret } from './fields.ts';
import { labels, t } from './i18n.ts';
import { encryptionKey, option, setOption } from './options.ts';
import { siteUrl } from './render.ts';
import { fold, words } from './seo/words.ts';

/**
 * One protection for everything visitors send: comments, forms and accounts. What looks like spam
 * is held with the reason and can be let through, so no message of a person is lost without a trace.
 */
export type Reason = 'trap' | 'work' | 'forged' | 'blocked' | 'links' | 'learned' | 'akismet' | 'turnstile';
export const REASONS: Record<Reason, string> = labels({
  trap: 'Wypełnione ukryte pole',
  work: 'Przeglądarka nie rozwiązała zagadki, a trwa atak',
  forged: 'Podrobiona zagadka',
  blocked: 'Słowo lub adres z Twojej listy',
  links: 'Dużo linków',
  learned: 'Podobne do wiadomości, które oznaczasz jako spam',
  akismet: 'Ocena Akismet',
  turnstile: 'Nie przeszło Turnstile',
});
export const reasonText = (reasons: string[]): string => reasons.map((reason) => REASONS[reason as Reason] ?? reason).join(', ');
export interface Sender {
  purpose: 'comment' | 'form' | 'account';
  read: (name: string) => string;
  address: string;
  agent: string;
  author: string;
  email: string;
  url?: string;
  text: string;
}
/** `retry` is for a form sent much too fast or left open for a day: the person is told to send it again. */
export interface Opinion {
  state: 'ok' | 'hold' | 'retry';
  reasons: Reason[];
}

const hash = (text: string): string => createHmac('sha256', encryptionKey()).update(`spam:${text}`).digest('hex').slice(0, 24);
/** Signs a filter can learn from: words, and where links and the sender come from. They are kept as keyed hashes, because they come from private messages. */
export function signs({ author, email, url = '', text }: Pick<Sender, 'author' | 'email' | 'url' | 'text'>): string[] {
  const hosts = [...`${url} ${text}`.matchAll(/https?:\/\/([\w.-]+)/gi)].map(
    (match) => `host:${match[1].toLowerCase().replace(/^www\./, '')}`,
  );
  const found = [
    ...words(fold(text)).filter((word) => word.length > 2 && word.length < 40),
    ...hosts,
    `links:${Math.min(5, hosts.length)}`,
    `mail:${email.toLowerCase().split('@')[1] ?? ''}`,
    ...words(fold(author)).map((word) => `name:${word}`),
  ];
  if (/[\u0400-\u04ff]/.test(text)) found.push('script:cyrillic');
  if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(text)) found.push('script:cjk');
  return [...new Set(found)].slice(0, 400).map(hash);
}
/** Row that counts whole messages. */
const TOTAL = 'total';
/** The filter says nothing until it has seen enough of both kinds. */
const ENOUGH = 8;
const chunks = <T>(list: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, (index + 1) * size));

/** How sure the filter is that a message is spam, from 0 to 1, or null while it still learns. */
export async function guess(sender: Pick<Sender, 'author' | 'email' | 'url' | 'text'>): Promise<number | null> {
  const total = await get<{ spam: number; good: number }>('SELECT spam, good FROM {spam_words} WHERE word = ?', TOTAL);
  if (!total || total.spam < ENOUGH || total.good < ENOUGH) return null;
  const list = signs(sender);
  const rows = (
    await Promise.all(
      chunks(list, 200).map((part) =>
        all<{ spam: number; good: number }>(
          `SELECT spam, good FROM {spam_words} WHERE word IN (${part.map(() => '?').join(', ')})`,
          ...part,
        ),
      ),
    )
  ).flat();
  // A sign seen once or twice says little, so its share is drawn towards the middle.
  const shares = rows
    .map(({ spam, good }) => {
      const [bad, fine] = [spam / total.spam, good / total.good];
      const seen = spam + good;
      return bad + fine === 0 ? 0.5 : (0.5 + seen * (bad / (bad + fine))) / (1 + seen);
    })
    .sort((a, b) => Math.abs(b - 0.5) - Math.abs(a - 0.5))
    .slice(0, 20);
  if (shares.length < 3) return null;
  const sum = shares.reduce((value, share) => value + Math.log(1 - share) - Math.log(share), 0);
  return 1 / (1 + Math.exp(sum));
}
/**
 * Learns from a decision of a person. `ref` names the message, so another decision about it takes
 * the previous lesson back and none counts twice.
 */
export async function learn(ref: string, sender: Pick<Sender, 'author' | 'email' | 'url' | 'text'>, isSpam: boolean): Promise<void> {
  const name = `lesson:${ref}`;
  const before = (await get<{ value: string }>('SELECT value FROM {spam_marks} WHERE name = ?', name))?.value;
  const lesson = isSpam ? 'spam' : 'good';
  if (before === lesson) return;
  await run('DELETE FROM {spam_marks} WHERE name = ?', name);
  if (!(await insertOnce(name, lesson))) return;
  for (const word of [TOTAL, ...signs(sender)]) {
    if (before) await run(`UPDATE {spam_words} SET ${before} = CASE WHEN ${before} > 0 THEN ${before} - 1 ELSE 0 END WHERE word = ?`, word);
    const { changes } = await run(`UPDATE {spam_words} SET ${lesson} = ${lesson} + 1 WHERE word = ?`, word);
    if (!changes)
      await insert('spam_words', { word, spam: Number(isSpam), good: Number(!isSpam) }).catch(() =>
        run(`UPDATE {spam_words} SET ${lesson} = ${lesson} + 1 WHERE word = ?`, word),
      );
  }
}
export const isLearned = async (ref: string): Promise<boolean> =>
  !!(await get('SELECT 1 AS found FROM {spam_marks} WHERE name = ?', `lesson:${ref}`));
const insertOnce = (name: string, value: string): Promise<boolean> =>
  insert('spam_marks', { name, value, created_at: now() }).then(
    () => true,
    () => false,
  );

/** Messages held within ten minutes that count as an attack, and how long the guard stays up after one. */
const ATTACK = 20;
const GUARD = 60 * 6e4;
export const isStrict = (): boolean =>
  option('spam_guard') === 'strict' || (option('spam_guard') === 'auto' && option('spam_until', '') > now());
export async function noteHeld(ref: string, reasons: string[]): Promise<void> {
  await insert('spam_log', { ref: ref.slice(0, 190), reasons: reasons.join(','), created_at: now() });
  if (option('spam_guard') !== 'auto') return;
  if ((await count('SELECT COUNT(*) FROM {spam_log} WHERE created_at >= ?', new Date(Date.now() - 6e5).toISOString())) < ATTACK) return;
  // The option reaches finished pages as well, so it changes once in a while and not with every message.
  if (option('spam_until', '') < new Date(Date.now() + GUARD / 2).toISOString())
    await setOption('spam_until', new Date(Date.now() + GUARD).toISOString());
}
export async function reasonsFor(refs: string[]): Promise<Map<string, string[]>> {
  if (!refs.length) return new Map();
  return new Map(
    (
      await all<{ ref: string; reasons: string }>(
        `SELECT ref, reasons FROM {spam_log} WHERE ref IN (${refs.map(() => '?').join(', ')}) ORDER BY id`,
        ...refs,
      )
    ).map((row) => [row.ref, row.reasons.split(',').filter(Boolean)]),
  );
}
/** Held messages of a day that are still kept; beyond that somebody only tries to fill the database. */
const KEPT = 1000;
export const hasRoom = async (): Promise<boolean> =>
  (await count('SELECT COUNT(*) FROM {spam_log} WHERE created_at >= ?', new Date(Date.now() - 864e5).toISOString())) < KEPT;

/** Checks the puzzle a browser solves while sending: missing without scripts, false when made up or used twice. */
async function solved(read: (name: string) => string): Promise<'yes' | 'missing' | 'no'> {
  const match = /^([0-9a-f]{16})\.(\d{1,12})$/.exec(read('work'));
  if (!read('work')) return 'missing';
  if (!match) return 'no';
  const digest = createHash('sha256')
    .update(`${read('check')}:${match[1]}:${match[2]}`)
    .digest();
  // The page may have been made before the guard went up, so the lighter puzzle still counts.
  if (Math.clz32(digest.readUInt32BE(0)) < effort(false)) return 'no';
  return (await insertOnce(`work:${hash(read('check') + match[1])}`, '')) ? 'yes' : 'no';
}
const TIME = 6000;
/** Asks a service of the owner's choice. Its failure never stops a message. */
async function askAkismet(sender: Sender): Promise<boolean> {
  const key = secret(option('spam_akismet'));
  if (!key) return false;
  const body = new URLSearchParams({
    api_key: key,
    blog: siteUrl('/'),
    user_ip: sender.address,
    user_agent: sender.agent,
    comment_type: { comment: 'comment', form: 'contact-form', account: 'signup' }[sender.purpose],
    comment_author: sender.author,
    comment_author_email: sender.email,
    comment_author_url: sender.url ?? '',
    comment_content: sender.text,
  });
  try {
    return (
      (
        await (
          await fetch('https://rest.akismet.com/1.1/comment-check', { method: 'POST', body, signal: AbortSignal.timeout(TIME) })
        ).text()
      ).trim() === 'true'
    );
  } catch (error) {
    console.error('[spam] Akismet', (error as Error).message);
    return false;
  }
}
async function failsTurnstile(sender: Sender): Promise<boolean> {
  const key = secret(option('spam_turnstile_secret'));
  if (!key || !option('spam_turnstile_key')) return false;
  const response = sender.read('cf-turnstile-response');
  if (!response) return true;
  try {
    const answer = (await (
      await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: new URLSearchParams({ secret: key, response, remoteip: sender.address }),
        signal: AbortSignal.timeout(TIME),
      })
    ).json()) as { success?: boolean };
    return answer.success === false;
  } catch (error) {
    console.error('[spam] Turnstile', (error as Error).message);
    return false;
  }
}

export const listed = ({
  author,
  email,
  url = '',
  text,
  address,
}: Pick<Sender, 'author' | 'email' | 'url' | 'text' | 'address'>): boolean =>
  isBlocked(option('comments_blocked'), [author, email, url, text], address);
export async function examine(sender: Sender): Promise<Opinion> {
  const verdict = judge(sender.purpose, sender.read);
  // A program that fills every field in; seldom also a browser that is too helpful, which is why the message is kept.
  if (verdict === 'bot') return { state: 'hold', reasons: ['trap'] };
  if (verdict === 'time') return { state: 'retry', reasons: [] };
  const reasons: Reason[] = [];
  const work = await solved(sender.read);
  if (work === 'no') reasons.push('forged');
  if (work === 'missing' && isStrict()) reasons.push('work');
  if (listed(sender)) reasons.push('blocked');
  if (sender.purpose === 'comment' && (sender.text.match(/https?:\/\//g) ?? []).length > 2) reasons.push('links');
  if (((await guess(sender)) ?? 0) > (work === 'yes' ? 0.95 : 0.85)) reasons.push('learned');
  // Nobody outside is asked about a message that is held anyway.
  if (!reasons.length && (await failsTurnstile(sender))) reasons.push('turnstile');
  if (!reasons.length && (await askAkismet(sender))) reasons.push('akismet');
  return { state: reasons.length ? 'hold' : 'ok', reasons };
}

/** Forgets used puzzles, old notes and words that taught little. */
export async function pruneSpam(): Promise<number> {
  const old = (days: number): string => new Date(Date.now() - days * 864e5).toISOString();
  const { changes } = await run(
    "DELETE FROM {spam_marks} WHERE (name LIKE 'work:%' AND created_at < ?) OR created_at < ?",
    old(2),
    old(400),
  );
  await run('DELETE FROM {spam_log} WHERE created_at < ?', old(Math.max(option('spam_days'), 1)));
  return (
    changes +
    (
      await run(
        "DELETE FROM {comments} WHERE status = 'spam' AND created_at < ? AND id NOT IN (SELECT parent_id FROM {comments} WHERE parent_id IS NOT NULL)",
        old(option('spam_days')),
      )
    ).changes
  );
}
export const guardText = (): string =>
  isStrict() ? t('Trwa zaostrzona ochrona przed spamem. Wiadomości bez rozwiązanej zagadki trafiają do zatrzymanych.') : '';
export { visitorKey };
