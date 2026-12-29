import { all, count, get, insert, json, now, run, surely } from '@/core/db';
import { labels, language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { isPassing, sendLetter, sendMail } from '@/core/mail';
import { readable } from '@/core/mail-look';
import { findMedia, mediaUrl } from '@/core/media';
import { option, setOption } from '@/core/options';
import { applyFilters } from '@/core/hooks';
import { excerpt, permalink, queryPosts, type Post } from '@/core/posts';
import { contentHtml, sign, siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { frame, markLinks, toLetter, toText } from './letter';
import { bounce, findPerson, listsOf, markOf, type Person } from './people';
import { audience, type Who } from './who';

export const TYPE = 'newsletter';
type Settings = Record<string, any>;
export const settingsOf = (): Settings => option('plugin_newsletter', {});
export type IssueStatus = 'waiting' | 'sending' | 'testing' | 'paused' | 'done';
export const ISSUE_STATUS: Record<IssueStatus, string> = labels({
  waiting: 'Zaplanowany',
  sending: 'W trakcie wysyłki',
  testing: 'Sprawdza tematy',
  paused: 'Wstrzymany',
  done: 'Wysłany',
});
export interface IssueData {
  lists: number[];
  /** Sent at the hour at which each person reads. */ best: boolean;
  /** Percent of people who get each of two subjects first, and hours to wait. */ share: number;
  hours: number;
  preview: string;
  /** Days after the event, for letters that go by themselves. */ days?: number;
  /** What such a letter waits for; joining when empty. */ event?: string;
  /** Only this form or this product. */ what?: string;
  /** Each time and not only the first one, but once a day at most. */ again?: boolean;
  /** Who of the lists gets it. */ who?: Who;
}
export interface Issue {
  id: number;
  make_key: string;
  /** `welcome` and `auto` are letters that go by themselves, after joining and after another event. */ kind:
    'issue' | 'digest' | 'welcome' | 'auto';
  post_id: number | null;
  status: IssueStatus;
  subject: string;
  second: string;
  html: string;
  text: string;
  links: string[];
  data: IssueData;
  starts_at: string;
  picked_at: string | null;
  winner: number;
  note: string;
  created_at: string;
  ended_at: string | null;
}
const hydrate = (row: any): Issue => ({ ...row, links: json(row.links, []), data: json(row.data, {}) });
export const findIssue = async (id: number): Promise<Issue | null> => {
  const row = await get('SELECT * FROM {nl_issues} WHERE id = ?', id);
  return row ? hydrate(row) : null;
};
export const issues = async (where = '1 = 1', ...values: (string | number)[]): Promise<Issue[]> =>
  (await all(`SELECT * FROM {nl_issues} WHERE ${where} ORDER BY id DESC`, ...values)).map(hydrate);
/** One page of sendings, without their letters, which are long. */
export const PER_PAGE = 50;
export const issuePage = async (page: number): Promise<Issue[]> =>
  (
    await all(
      "SELECT id, make_key, kind, post_id, status, subject, second, data, starts_at, picked_at, winner, note, created_at, ended_at FROM {nl_issues} WHERE kind NOT IN ('welcome', 'auto') ORDER BY id DESC LIMIT ? OFFSET ?",
      PER_PAGE,
      (page - 1) * PER_PAGE,
    )
  ).map(hydrate);

/** Marks addresses of this site for programs that count visits. An address that has marks of its own keeps them. */
export function campaign(link: string, name: string): string {
  if (!name || !URL.canParse(link)) return link;
  const url = new URL(link);
  if (!/^https?:$/.test(url.protocol) || url.host !== new URL(siteUrl('/')).host || url.searchParams.has('utm_source')) return link;
  url.searchParams.set('utm_source', 'newsletter');
  url.searchParams.set('utm_medium', 'email');
  url.searchParams.set('utm_campaign', name);
  return url.href;
}
/** The letter of an entry, the same for everybody. Marks in it are filled in for each reader. */
export async function compose(
  post: Post,
  code = post.language || mainLanguage(),
): Promise<{ html: string; text: string; links: string[]; preview: string }> {
  return withLanguage(code, true, async () => {
    const page = siteUrl(await permalink(post));
    const body = toLetter(await contentHtml(post, null), {
      color: await colorOf(),
      site: siteUrl(''),
      page,
      watch: t('Obejrzyj na stronie'),
    });
    return build(post.title, post.excerpt || toText(body).slice(0, 140), body, post.status === 'publish' ? page : '');
  });
}
const lookOf = async () => {
  const picture = await findMedia(option('mail_logo'));
  return applyFilters('mail.look', { logo: picture ? siteUrl(mediaUrl(picture)) : '', color: '', footer: option('mail_footer') });
};
const colorOf = async (): Promise<string> => readable((await lookOf()).color);
export async function build(
  title: string,
  preview: string,
  body: string,
  page: string,
): Promise<{ html: string; text: string; links: string[]; preview: string }> {
  const look = await lookOf();
  const settings = settingsOf();
  // The law wants to know who writes, so the address of the sender stands in every letter.
  const sender = String(settings.address ?? '').trim() || look.footer.trim();
  const footer = `${sender ? `${escapeHtml(sender).replace(/\r?\n/g, '<br>')}<br>` : ''}${escapeHtml(t('Dostajesz ten list, bo zapisano ten adres na stronie {site}.', { site: option('site_title') }))}<br><a href="%%LEAVE%%" style="color:#5b6472">${escapeHtml(t('Wypisz mnie'))}</a> &nbsp; <a href="%%SETTINGS%%" style="color:#5b6472">${escapeHtml(t('Zmień, co dostaję'))}</a>${page ? ` &nbsp; <a href="${escapeHtml(page)}" style="color:#5b6472">${escapeHtml(t('Czytaj w przeglądarce'))}</a>` : ''}`;
  const whole = frame({
    title,
    preview,
    body,
    footer,
    color: readable(look.color),
    logo: look.logo,
    site: option('site_title'),
    language: language(),
  });
  const { html, links } = markLinks(whole);
  const text = `${title}\n\n${toText(body)}\n\n---\n${sender ? `${sender}\n` : ''}${t('Wypisz mnie')}: %%LEAVE%%\n${t('Zmień, co dostaję')}: %%SETTINGS%%`;
  return { html, text, links, preview };
}
let pathOf: (code: string) => Promise<string> = async () => '/';
export const usePath = (path: typeof pathOf): void => {
  pathOf = path;
};
/** Stands for leaving among links of a letter, as -1 stands for opening. */
export const LEFT = -2;
export const hitMark = (issue: number, version: number, link: number): string => {
  const text = `${issue}.${version}.${link}`;
  return `${text}.${sign(`hit:${text}`).slice(0, 22)}`;
};
export function readHit(mark: string): { issue: number; version: number; link: number } | null {
  const [issue, version, link, signature = ''] = mark.split('.');
  const text = `${issue}.${version}.${link}`;
  return signature.length === 22 && sign(`hit:${text}`).slice(0, 22) === signature
    ? { issue: Number(issue), version: Number(version), link: Number(link) }
    : null;
}
/** Fills a letter in for one person. A name goes into the addresses only when that person agreed to it. */
export async function fill(
  issue: Pick<Issue, 'id' | 'html' | 'text' | 'links' | 'subject' | 'second'>,
  person: Pick<Person, 'id' | 'name' | 'track' | 'language'>,
  version: number,
  send = 0,
): Promise<{ subject: string; html: string; text: string; headers: Record<string, string> }> {
  const mark = markOf(person.id);
  // Says which letter made somebody leave, and nothing about who it was.
  const from = issue.id > 0 ? `&i=${hitMark(issue.id, version, LEFT)}` : '';
  const [leave, settings] = [
    siteUrl(`/pressa/newsletter/leave?p=${mark}${from}`),
    siteUrl(`${await pathOf(person.language || mainLanguage())}?newsletter=${mark}${from}`),
  ];
  const own = person.track && send ? `&s=${send}.${sign(`send:${send}`).slice(0, 22)}` : '';
  const count = settingsOf().stats !== false && issue.id > 0;
  const go = (index: number): string =>
    count ? siteUrl(`/pressa/newsletter/go?l=${hitMark(issue.id, version, index)}${own}`) : issue.links[index];
  const name = person.name.split(' ')[0] || '';
  const put = (text: string, clean: (value: string) => string): string =>
    text
      .replaceAll('%%LEAVE%%', clean(leave))
      .replaceAll('%%SETTINGS%%', clean(settings))
      .replace(/%%LINK(\d+)%%/g, (_, index: string) => clean(go(Number(index))))
      .replace(/\{(?:imię|name)(?:\|([^{}]*))?\}/gi, (_, other: string = '') => clean(name || other));
  const pixel = count
    ? `<img src="${escapeHtml(siteUrl(`/pressa/newsletter/open?l=${hitMark(issue.id, version, -1)}${own}`))}" alt="" width="1" height="1" style="display:block;border:0">`
    : '';
  return {
    subject: put(version === 1 && issue.second ? issue.second : issue.subject, (value) => value),
    html: put(issue.html, escapeHtml).replace('</body>', `${pixel}</body>`),
    text: put(issue.text, (value) => value),
    headers: { 'List-Unsubscribe': `<${leave}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', Precedence: 'bulk' },
  };
}

/** Plans the sending of an entry. The letter is made now, so later changes of the entry do not touch what people get. */
export async function planIssue(
  key: string,
  post: Post,
  data: IssueData,
  starts: string,
  second = '',
  kind: Issue['kind'] = 'issue',
  utm = '',
): Promise<Issue> {
  const known = await get('SELECT * FROM {nl_issues} WHERE make_key = ?', key);
  if (known) return hydrate(known);
  if (!data.lists.length) throw new Error('Wybierz listę odbiorców.');
  if (!post.title.trim()) throw new Error('List musi mieć temat, czyli tytuł.');
  const { html, text, links, preview } = await compose(post);
  const id = await insert('nl_issues', {
    make_key: key,
    kind,
    post_id: post.id,
    status: 'waiting',
    subject: post.title,
    second: second.trim().slice(0, 480),
    html,
    text,
    links: JSON.stringify(links.map((link) => campaign(link, utm))),
    data: JSON.stringify({ ...data, preview }),
    starts_at: starts,
    picked_at: null,
    winner: 0,
    note: '',
    created_at: now(),
    ended_at: null,
  });
  return (await findIssue(id))!;
}
const HOUR = 36e5;
/** The next moment when clocks of the site show this hour. */
export function atHour(from: number, hour: number): string {
  const zone = option('timezone');
  for (let step = 0; step < 25; step++) {
    const at = from + step * HOUR;
    if (Number(new Date(at).toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: zone })) % 24 === hour)
      return new Date(step ? Math.floor(at / HOUR) * HOUR : at).toISOString();
  }
  return new Date(from).toISOString();
}
/** Writes down who gets a letter. It may be repeated after a break: one person gets one row. */
export async function address(issue: Issue): Promise<number> {
  const { lists: wanted, best, share, who } = issue.data;
  const { from, values } = audience(wanted, who);
  const people = await all<{ id: number; hour: number | null }>(`SELECT DISTINCT p.id, p.hour FROM ${from} ORDER BY p.id`, ...values);
  const start = Math.max(Date.now(), Date.parse(issue.starts_at));
  const tests = issue.second && share > 0 && people.length >= 20 ? Math.max(5, Math.floor((people.length * Math.min(50, share)) / 100)) : 0;
  // Spread over the list by a hash and not by the order of joining, so both groups are alike.
  const order = [...people].sort((a, b) => sign(`ab:${issue.id}:${a.id}`).localeCompare(sign(`ab:${issue.id}:${b.id}`)));
  const group = new Map(order.map((one, index) => [one.id, index < tests ? 0 : index < tests * 2 ? 1 : tests ? -1 : 0]));
  let added = 0;
  for (let at = 0; at < people.length; at += 200) {
    const part = people.slice(at, at + 200);
    const there = new Set(
      (
        await all<{ person_id: number }>(
          `SELECT person_id FROM {nl_sends} WHERE issue_id = ? AND person_id IN (${part.map(() => '?').join(', ')})`,
          issue.id,
          ...part.map((one) => one.id),
        )
      ).map((row) => Number(row.person_id)),
    );
    const fresh = part.filter((one) => !there.has(Number(one.id)));
    if (!fresh.length) continue;
    await run(
      `INSERT INTO {nl_sends} (make_key, issue_id, person_id, version, status, due_at, tries, error) VALUES ${fresh.map(() => "(?, ?, ?, ?, 'wait', ?, 0, '')").join(', ')}`,
      ...fresh.flatMap((one) => {
        const version = group.get(one.id)!;
        return [
          `${issue.id}:${one.id}`,
          issue.id,
          one.id,
          version,
          best && version >= 0 && !tests && one.hour !== null ? atHour(start, Number(one.hour)) : new Date(start).toISOString(),
        ];
      }),
    );
    added += fresh.length;
  }
  return tests ? -added : added;
}
/** Opens and clicks of a version, without names. */
export async function hitsOf(issue: number): Promise<{ version: number; link: number; hits: number }[]> {
  return (
    await all<{ version: number; link: number; hits: number }>('SELECT version, link, hits FROM {nl_hits} WHERE issue_id = ?', issue)
  ).map((row) => ({ version: Number(row.version), link: Number(row.link), hits: Number(row.hits) }));
}
/** The better subject. Opens say it first; clicks decide when they are close, because some programs open every letter by themselves. */
export async function pickWinner(issue: Issue): Promise<number> {
  const hits = await hitsOf(issue.id);
  const rate = async (version: number): Promise<[number, number]> => {
    const sent = Math.max(
      1,
      await count("SELECT COUNT(*) FROM {nl_sends} WHERE issue_id = ? AND version = ? AND status = 'sent'", issue.id, version),
    );
    const sum = (test: (link: number) => boolean): number =>
      hits.filter((one) => one.version === version && test(one.link)).reduce((all_, one) => all_ + one.hits, 0) / sent;
    return [sum((link) => link === -1), sum((link) => link >= 0)];
  };
  const [a, b] = [await rate(0), await rate(1)];
  return Math.abs(a[0] - b[0]) > 0.02 ? Number(b[0] > a[0]) : Number(b[1] > a[1]);
}
/** Too many letters coming back harm every later one, so sending stops and waits for a person. */
const LEAST = 50;
async function isHurt(issue: Issue): Promise<string> {
  const rows = await all<{ status: string; n: number }>(
    'SELECT status, COUNT(*) AS n FROM {nl_sends} WHERE issue_id = ? GROUP BY status',
    issue.id,
  );
  const of = (...names: string[]): number => rows.filter((row) => names.includes(row.status)).reduce((sum, row) => sum + Number(row.n), 0);
  const [out, back, spam] = [of('sent', 'failed', 'bounced', 'spam'), of('failed', 'bounced'), of('spam')];
  if (out < LEAST) return '';
  const most = Math.min(50, Math.max(1, Number(settingsOf().most_back) || 5));
  if ((back * 100) / out > most)
    return t(
      'Wraca {percent}% listów. Sprawdź listę i ustawienia poczty, zanim wznowisz.',
      { percent: Math.round((back * 100) / out) },
      mainLanguage(),
    );
  return (spam * 1000) / out > 3 ? t('Zbyt wiele osób zgłasza spam. Sprawdź, czy odbiorcy zapisali się sami.', {}, mainLanguage()) : '';
}
export async function pause(issue: Issue, note: string): Promise<void> {
  if (
    !(
      await run(
        "UPDATE {nl_issues} SET status = 'paused', note = ? WHERE id = ? AND status IN ('waiting', 'sending', 'testing')",
        note.slice(0, 480),
        issue.id,
      )
    ).changes ||
    !note
  )
    return;
  const to = settingsOf().notify || option('admin_email');
  if (to)
    await sendMail({
      to,
      subject: t('Newsletter wstrzymany: {title}', { title: issue.subject }, mainLanguage()),
      html: `<p>${escapeHtml(note)}</p><p><a href="${siteUrl(`/admin/x/newsletter/issues?id=${issue.id}`)}">${escapeHtml(issue.subject)}</a></p>`,
    }).catch((error) => console.error('[newsletter]', error.message));
}
export const resume = async (id: number): Promise<void> => {
  await run(
    "UPDATE {nl_issues} SET status = CASE WHEN kind IN ('welcome', 'auto') THEN 'sending' WHEN picked_at IS NULL AND EXISTS (SELECT 1 FROM {nl_sends} s WHERE s.issue_id = {nl_issues}.id AND s.version = -1) THEN 'testing' WHEN EXISTS (SELECT 1 FROM {nl_sends} s WHERE s.issue_id = {nl_issues}.id) THEN 'sending' ELSE 'waiting' END, note = '' WHERE id = ? AND status = 'paused'",
    id,
  );
};

/**
 * Holds letters that a restored copy brings back as not sent, because they may have gone out after
 * the copy was made. A person decides about whole issues, and single letters of series are given up.
 */
async function holdRestored(): Promise<void> {
  const restored = option<string>('restored_at', '');
  if (!restored || restored === option<string>('newsletter_restored_state', '')) return;
  for (const issue of await issues(
    "kind NOT IN ('welcome', 'auto') AND (status IN ('sending', 'testing') OR (status = 'waiting' AND starts_at <= ?))",
    restored,
  ))
    await pause(issue, t('Przywrócono kopię witryny. Sprawdź, czy ten list już nie wyszedł, zanim wznowisz.', {}, mainLanguage()));
  await run(
    "UPDATE {nl_sends} SET status = 'failed', error = ? WHERE status IN ('wait', 'busy') AND due_at <= ? AND issue_id IN (SELECT id FROM {nl_issues} WHERE kind IN ('welcome', 'auto'))",
    t('Wysyłanie zostało przerwane.', {}, mainLanguage()),
    restored,
  );
  await setOption('newsletter_restored_state', restored);
}

/** Moves every letter one step on: starts it, picks a subject, ends it. */
export async function steer(): Promise<void> {
  await holdRestored();
  for (const issue of await issues("status = 'waiting' AND kind NOT IN ('welcome', 'auto') AND starts_at <= ?", now())) {
    const added = await address(issue);
    await run("UPDATE {nl_issues} SET status = ? WHERE id = ? AND status = 'waiting'", added < 0 ? 'testing' : 'sending', issue.id);
  }
  for (const issue of await issues("status = 'testing'")) {
    const last = (await get<{ at: string | null; left: number }>(
      "SELECT MAX(sent_at) AS at, SUM(CASE WHEN status IN ('wait', 'busy') AND version >= 0 THEN 1 ELSE 0 END) AS left_ FROM {nl_sends} WHERE issue_id = ?",
      issue.id,
    )) as any;
    if (Number(last?.left_) || !last?.at || Date.parse(last.at) + Math.max(1, issue.data.hours || 4) * HOUR > Date.now()) continue;
    const winner = await pickWinner(issue);
    if (
      !(
        await run(
          "UPDATE {nl_issues} SET status = 'sending', winner = ?, picked_at = ? WHERE id = ? AND status = 'testing'",
          winner,
          now(),
          issue.id,
        )
      ).changes
    )
      continue;
    for (const row of await all<{ id: number; hour: number | null }>(
      "SELECT s.id, p.hour FROM {nl_sends} s LEFT JOIN {nl_people} p ON p.id = s.person_id WHERE s.issue_id = ? AND s.version = -1 AND s.status = 'wait'",
      issue.id,
    ))
      await run(
        'UPDATE {nl_sends} SET version = ?, due_at = ? WHERE id = ?',
        winner,
        issue.data.best && row.hour !== null ? atHour(Date.now(), Number(row.hour)) : now(),
        row.id,
      );
  }
  for (const issue of await issues("status = 'sending' AND kind NOT IN ('welcome', 'auto')"))
    if (!(await count("SELECT COUNT(*) FROM {nl_sends} WHERE issue_id = ? AND status IN ('wait', 'busy')", issue.id)))
      await run("UPDATE {nl_issues} SET status = 'done', ended_at = ? WHERE id = ? AND status = 'sending'", now(), issue.id);
}
const DEAD = 15 * 6e4;
let working = false;
/**
 * Sends what is due, no faster than the service allows. A letter is taken before it goes, so two
 * runs never send it twice; one taken by a run that died is not sent again, because nobody knows
 * whether it went.
 */
export async function deliver(budget = 50_000): Promise<number> {
  if (working) return 0;
  working = true;
  try {
    await steer();
    await run(
      "UPDATE {nl_sends} SET status = 'failed', error = ? WHERE status = 'busy' AND due_at < ?",
      t('Wysyłanie zostało przerwane.', {}, mainLanguage()),
      new Date(Date.now() - DEAD).toISOString(),
    );
    const hourly = Math.max(1, Number(settingsOf().hourly) || 300);
    const done = await count('SELECT COUNT(*) FROM {nl_sends} WHERE sent_at >= ?', new Date(Date.now() - HOUR).toISOString());
    // Evenly through the hour, because many services look at bursts.
    const most = Math.min(hourly - done, Math.max(1, Math.ceil(hourly / 60)));
    if (most <= 0) return 0;
    const rows = await all<{ id: number; issue_id: number; person_id: number; version: number; tries: number }>(
      "SELECT s.* FROM {nl_sends} s JOIN {nl_issues} i ON i.id = s.issue_id WHERE s.status = 'wait' AND s.version >= 0 AND s.due_at <= ? AND i.status IN ('sending', 'testing') ORDER BY s.due_at, s.id LIMIT ?",
      now(),
      most,
    );
    const letters = new Map<number, Issue>();
    const until = Date.now() + budget;
    let sent = 0;
    for (const row of rows) {
      if (Date.now() > until) break;
      if (!letters.has(row.issue_id)) letters.set(row.issue_id, (await findIssue(row.issue_id))!);
      const issue = letters.get(row.issue_id)!;
      if (
        !(await run("UPDATE {nl_sends} SET status = 'busy', due_at = ?, tries = tries + 1 WHERE id = ? AND status = 'wait'", now(), row.id))
          .changes
      )
        continue;
      const person = await surely(() => findPerson(row.person_id));
      // Somebody may have left between planning and now.
      if (person?.status !== 'active') {
        await surely(() => run("UPDATE {nl_sends} SET status = 'left' WHERE id = ?", row.id));
        continue;
      }
      try {
        const letter = await surely(() => fill(issue, person, row.version, row.id));
        await sendLetter({ to: person.email, ...letter, ...(settingsOf().reply ? { replyTo: String(settingsOf().reply) } : {}) });
        // The letter has left. An outage of the database here must not look like a letter that has not.
        await surely(() => run("UPDATE {nl_sends} SET status = 'sent', sent_at = ?, error = '' WHERE id = ?", now(), row.id));
        // A report comes some time after the letter, so only the letter before this one can tell that the box takes mail again.
        if (person.misses)
          await surely(async () => {
            const before = await get<{ error: string }>(
              "SELECT error FROM {nl_sends} WHERE person_id = ? AND status = 'sent' AND id <> ? ORDER BY sent_at DESC, id DESC LIMIT 1",
              person.id,
              row.id,
            );
            if (before && !before.error) await run('UPDATE {nl_people} SET misses = 0 WHERE id = ?', person.id);
          });
        sent++;
      } catch (error) {
        const text = String((error as Error).message ?? error).slice(0, 480);
        if (isPassing(error) && row.tries < 4) {
          await surely(() =>
            run(
              "UPDATE {nl_sends} SET status = 'wait', due_at = ?, error = ? WHERE id = ?",
              new Date(Date.now() + [5, 30, 120, 480][row.tries] * 6e4).toISOString(),
              text,
              row.id,
            ),
          );
          // A server out of reach is out of reach for everybody.
          if (!(Number((error as any).responseCode) >= 400)) break;
          continue;
        }
        const refused = /\b(5[0-5]\d)\b/.test(String((error as any).responseCode ?? '')) && isAddress(text);
        await surely(() => run('UPDATE {nl_sends} SET status = ?, error = ? WHERE id = ?', refused ? 'bounced' : 'failed', text, row.id));
        if (refused) await bounce(person.id, true);
        const hurt = await isHurt(issue);
        // A fault that is not about one address will come back with everybody.
        if (hurt || (!refused && !isPassing(error))) {
          await pause(issue, hurt || text);
          break;
        }
      }
    }
    await steer();
    return sent;
  } finally {
    working = false;
  }
}
/** Whether a refusal speaks about the address and not about the sender, a password or a limit. */
const isAddress = (text: string): boolean =>
  /\b5\.1\.\d|user unknown|no such user|unknown (user|recipient)|recipient (address )?rejected|mailbox (not found|unavailable|does not exist)|does not exist|invalid (recipient|address|mailbox)|address rejected|inactive recipient/i.test(
    text,
  ) && !/\b5\.7\.\d|spam|blocked|blacklist|authenticat|relay/i.test(text);
export const isHard = isAddress;
/** Takes a report that a letter came back or was called spam. */
export async function takeReport(email: string, kind: 'hard' | 'soft' | 'spam'): Promise<boolean> {
  const person = await get<Person>('SELECT * FROM {nl_people} WHERE LOWER(email) = ?', email.trim().toLowerCase());
  if (!person) return false;
  const last = await get<{ id: number; issue_id: number; error: string }>(
    "SELECT id, issue_id, error FROM {nl_sends} WHERE person_id = ? AND status = 'sent' ORDER BY sent_at DESC, id DESC LIMIT 1",
    person.id,
  );
  // Services tell about one letter many times, and that is still one letter.
  if (kind === 'soft' && last?.error) return true;
  if (kind === 'soft' && last)
    await run('UPDATE {nl_sends} SET error = ? WHERE id = ?', t('Skrzynka chwilowo nie przyjmuje listów.', {}, mainLanguage()), last.id);
  if (last && kind !== 'soft') await run('UPDATE {nl_sends} SET status = ? WHERE id = ?', kind === 'spam' ? 'spam' : 'bounced', last.id);
  if (kind === 'spam') {
    const { leave } = await import('./people');
    await leave(person.id, 'complained');
  } else await bounce(person.id, kind === 'hard');
  const issue = last ? await findIssue(last.issue_id) : null;
  if (issue && ['sending', 'testing'].includes(issue.status)) {
    const hurt = await isHurt(issue);
    if (hurt) await pause(issue, hurt);
  }
  return true;
}

/** Counts an open, a click or a leaving. Link -1 stands for opening. */
export async function hit(mark: { issue: number; version: number; link: number }, own = ''): Promise<void> {
  const name = `${mark.issue}:${mark.version}:${mark.link}`;
  if (!(await run('UPDATE {nl_hits} SET hits = hits + 1 WHERE name = ?', name)).changes)
    await insert('nl_hits', { name, issue_id: mark.issue, version: mark.version, link: mark.link, hits: 1 }).catch(() =>
      run('UPDATE {nl_hits} SET hits = hits + 1 WHERE name = ?', name),
    );
  const [send, signature = ''] = own.split('.');
  if (!signature || sign(`send:${send}`).slice(0, 22) !== signature) return;
  const row = await get<{ person_id: number | null; issue_id: number }>(
    'SELECT person_id, issue_id FROM {nl_sends} WHERE id = ?',
    Number(send),
  );
  const person = row?.person_id && row.issue_id === mark.issue ? await findPerson(row.person_id) : undefined;
  // The consent may have been taken back after the letter went out.
  if (!person?.track || mark.link === LEFT) return;
  await run(
    `UPDATE {nl_sends} SET opened_at = COALESCE(opened_at, ?)${mark.link >= 0 ? ', clicked_at = COALESCE(clicked_at, ?)' : ''} WHERE id = ?`,
    ...(mark.link >= 0 ? [now(), now()] : [now()]),
    Number(send),
  );
  const hour = Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: option('timezone') })) % 24;
  await run('UPDATE {nl_people} SET hour = ? WHERE id = ?', hour, person.id);
}

const plan = async (issue: Issue, person: number, key = `${issue.id}:${person}`): Promise<void> => {
  if (await get('SELECT 1 AS found FROM {nl_sends} WHERE make_key = ?', key)) return;
  await insert('nl_sends', {
    make_key: key,
    issue_id: issue.id,
    person_id: person,
    version: 0,
    status: 'wait',
    due_at: new Date(Date.now() + (issue.data.days ?? 0) * 864e5).toISOString(),
    tries: 0,
    error: '',
    sent_at: null,
    opened_at: null,
    clicked_at: null,
  }).catch(() => undefined);
};
/** Starts the welcome for a person: every letter of the series gets its day. A stopped letter waits until it goes on. */
export async function welcome(person: number, lists: number[]): Promise<void> {
  for (const issue of await issues("kind = 'welcome' AND status IN ('sending', 'paused')"))
    if (issue.data.lists.some((list) => lists.includes(list))) await plan(issue, person);
}
/** Events after which a letter may go by itself. Who gets it must already want letters from one of its lists. */
export const AUTO: Record<string, string> = labels({
  joined: 'Zapis na newsletter',
  'order.created': 'Zamówienie w sklepie',
  'order.done': 'Zakończone zamówienie',
  'booking.made': 'Rezerwacja terminu',
  'form.sent': 'Zgłoszenie z formularza',
  'user.created': 'Nowe konto',
});
export async function follow(event: string, data: Record<string, any>): Promise<void> {
  const name = event === 'order.status' && data.status === 'done' ? 'order.done' : event;
  if (!Object.hasOwn(AUTO, name) || !data.email) return;
  const waiting = (await issues("kind = 'auto' AND status IN ('sending', 'paused')")).filter((issue) => issue.data.event === name);
  if (!waiting.length) return;
  const person = await get<Person>('SELECT * FROM {nl_people} WHERE LOWER(email) = ?', String(data.email).trim().toLowerCase());
  if (person?.status !== 'active') return;
  const mine = await listsOf(person.id);
  for (const issue of waiting) {
    const { lists, what, again } = issue.data;
    if (!lists.some((list) => mine.includes(list))) continue;
    if (what && name === 'form.sent' && data.form_id !== what) continue;
    if (
      what &&
      name.startsWith('order.') &&
      !(await get('SELECT 1 AS found FROM {shop_lines} WHERE order_id = ? AND post_id = ?', Number(data.id), Number(what)))
    )
      continue;
    await plan(issue, person.id, again ? `${issue.id}:${person.id}:${now().slice(0, 10)}` : undefined);
  }
}
/** Lists of the summary. Those that are gone are left out, and with none chosen it goes to the first one. */
export const digestLists = (value: unknown): number[] =>
  (Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/)).map(Number).filter((id) => Number.isInteger(id) && id > 0);
/** Makes a letter of what was published since the last one, when there is anything new. */
export async function digest(period: string): Promise<Issue | null> {
  const settings = settingsOf();
  const known = (await all<{ id: number }>('SELECT id FROM {nl_lists} ORDER BY id')).map((row) => Number(row.id));
  const named = digestLists(settings.digest_lists).filter((id) => known.includes(id));
  const wanted = named.length ? named : known.slice(0, 1);
  if (!wanted.length) return null;
  const last = await get<{ created_at: string }>("SELECT created_at FROM {nl_issues} WHERE kind = 'digest' ORDER BY id DESC LIMIT 1");
  const since = last?.created_at ?? new Date(Date.now() - (period === 'day' ? 1 : period === 'month' ? 31 : 7) * 864e5).toISOString();
  const { posts } = await queryPosts({ total: false, perPage: 30 });
  const fresh = posts.filter((post) => post.published_at! > since).slice(0, 15);
  if (!fresh.length) return null;
  return withLanguage(mainLanguage(), true, async () => {
    const color = await colorOf();
    const items = await Promise.all(
      fresh.map(async (post) => {
        const url = escapeHtml(siteUrl(await permalink(post)));
        const picture = await findMedia(post.featured_id);
        return `${picture ? `<p><a href="${url}"><img src="${escapeHtml(siteUrl(mediaUrl(picture, 'medium')))}" alt="" width="560"></a></p>` : ''}<h2><a href="${url}">${escapeHtml(post.title)}</a></h2><p>${escapeHtml(await excerpt(post))}</p>`;
      }),
    );
    const title = String(settings.digest_title ?? '').trim() || t('Nowości: {title}', { title: fresh[0].title });
    const { html, text, links, preview } = await build(
      title,
      fresh
        .map((post) => post.title)
        .join(' · ')
        .slice(0, 140),
      toLetter(items.join('<hr>'), { color, site: siteUrl(''), page: siteUrl('/'), watch: '' }),
      '',
    );
    const id = await insert('nl_issues', {
      make_key: `digest:${fresh[0].id}:${since}`,
      kind: 'digest',
      post_id: null,
      status: 'waiting',
      subject: title,
      second: '',
      html,
      text,
      links: JSON.stringify(links.map((link) => campaign(link, settings.utm === false ? '' : `digest-${now().slice(0, 10)}`))),
      data: JSON.stringify({ lists: wanted, best: !!settings.digest_best, share: 0, hours: 0, preview }),
      starts_at: now(),
      picked_at: null,
      winner: 0,
      note: '',
      created_at: now(),
      ended_at: null,
    }).catch(() => 0);
    return id ? findIssue(id) : null;
  });
}
