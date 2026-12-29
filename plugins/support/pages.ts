import { answerFrom, isReady } from '@/core/ai';
import { trapHtml } from '@/core/antispam';
import { all } from '@/core/db';
import { language, t, own } from '@/core/i18n';
import { formatDate, meta, permalink, postTerms, terms, type Post, type Term } from '@/core/posts';
import { openPart } from '@/core/closed';
import { searchPosts } from '@/core/search';
import { meaning } from '@/core/seo/words';
import { can, findUser } from '@/core/users';
import { escapeHtml, plain } from '@/core/util';
import { openText } from '@/core/when';
import { currentVisit } from '@/core/visit';
import {
  ARTICLE,
  CHANGE,
  entriesOf,
  EXTRA,
  health,
  IMPACT,
  markOf,
  settingsOf,
  STATE,
  STATUS,
  ticketBy,
  TOPIC,
  VERSION,
  type Health,
  type Incident,
  type Ticket,
} from './model';
import { htmlOf } from './mail';

const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values));
const asked = (name: string): string => currentVisit()?.url.searchParams.get(name) ?? '';
const moment = (value: string): string => escapeHtml(formatDate(value, { dateStyle: 'medium', timeStyle: 'short' }));

/* Articles */
const articles = async (topic: number): Promise<Post[]> =>
  all<Post>(
    "SELECT p.* FROM {posts} p JOIN {term_links} l ON l.post_id = p.id WHERE l.term_id = ? AND p.type = ? AND p.status = 'publish' AND p.language IN (?, '') ORDER BY p.position, p.title LIMIT 200",
    topic,
    ARTICLE,
    language(),
  );
/** The tree of topics with their articles. On an article the branch it belongs to stands open. */
export async function treeHtml(current: Post | null): Promise<string> {
  const all_ = await terms(TOPIC);
  const open = new Set<number>();
  if (current)
    for (const term of await postTerms(current.id, TOPIC))
      for (let one: Term | undefined = term; one; one = one.parent_id ? all_.find((item) => item.id === one!.parent_id) : undefined)
        open.add(one.id);
  const branch = async (parent: number | null): Promise<string> => {
    const items = await Promise.all(
      all_
        .filter((term) => (term.parent_id ?? null) === parent)
        .map(async (term) => {
          const [below, list] = [await branch(term.id), await articles(term.id)];
          if (!below && !list.length) return '';
          const links = (
            await Promise.all(
              list.map(
                async (post) =>
                  `<li><a href="${escapeHtml(await permalink(post))}"${post.id === current?.id ? ' aria-current="page"' : ''}>${escapeHtml(post.title)}</a></li>`,
              ),
            )
          ).join('');
          return `<li><details${open.has(term.id) || (!current && parent === null) ? ' open' : ''}><summary>${escapeHtml(term.name)}</summary><ul>${below}${links}</ul></details></li>`;
        }),
    );
    return items.join('');
  };
  const tree = await branch(null);
  return tree ? `<nav class="hd-tree" aria-label="${say('Tematy pomocy')}"><ul>${tree}</ul></nav>` : '';
}
export const searchHtml = (): string =>
  `<form class="hd-search" role="search" action="" method="get" data-hd-suggest data-plugin="support"><label class="hd-hidden" for="hd-q">${say('Czego szukasz?')}</label><input id="hd-q" type="search" name="hd" value="${escapeHtml(asked('hd').slice(0, 200))}" placeholder="${say('Czego szukasz?')}" autocomplete="off"><button>${say('Szukaj')}</button><ul class="hd-found" aria-live="polite"></ul></form>`;
export async function suggest(question: string, limit = 5): Promise<{ title: string; url: string; about: string }[]> {
  if (question.trim().length < 3) return [];
  return Promise.all(
    (await related(question, limit)).map(async (post) => ({
      title: post.title,
      url: await permalink(post),
      about: (post.excerpt || plain(openText(post.closed ? openPart(post.content) : post.content))).slice(0, 140),
    })),
  );
}
export async function centerHtml(): Promise<string> {
  const question = asked('hd');
  const found = question ? await suggest(question, 20) : [];
  const answer = question
    ? found.length
      ? `<ul class="hd-results">${found.map((item) => `<li><a href="${escapeHtml(item.url)}">${escapeHtml(item.title)}</a><p>${escapeHtml(item.about)}</p></li>`).join('')}</ul>`
      : `<p>${say('Nic nie pasuje. Spróbuj innych słów albo napisz do nas.')}</p>`
    : '';
  return `<section class="hd">${searchHtml()}${answer}${await treeHtml(null)}</section>`;
}
/** Versions of an article, a word whether it helped, and neighbours. Stands under every article. */
export async function afterArticle(post: Post): Promise<string> {
  const fields = await meta(post.id);
  const key = String(fields.hd_same ?? '').trim();
  let versions = '';
  let notice = '';
  if (key) {
    const rows = await all<Post & { version_name: string }>(
      "SELECT p.*, v.name AS version_name FROM {posts} p JOIN {post_meta} m ON m.post_id = p.id AND m.name = 'hd_same' AND m.value = ? JOIN {term_links} l ON l.post_id = p.id JOIN {terms} v ON v.id = l.term_id AND v.taxonomy = ? WHERE p.type = ? AND p.status = 'publish' AND p.language IN (?, '')",
      JSON.stringify(key),
      VERSION,
      ARTICLE,
      language(),
    );
    rows.sort((a, b) => b.version_name.localeCompare(a.version_name, 'en', { numeric: true }));
    if (rows.length > 1) {
      versions = `<nav class="hd-versions" aria-label="${say('Wersje tego artykułu')}"><span>${say('Wersja')}:</span> ${(await Promise.all(rows.map(async (row) => (row.id === post.id ? `<strong aria-current="page">${escapeHtml(row.version_name)}</strong>` : `<a href="${escapeHtml(await permalink(row))}">${escapeHtml(row.version_name)}</a>`)))).join(' ')}</nav>`;
      if (rows[0].id !== post.id && rows.some((row) => row.id === post.id))
        notice = `<p class="hd-message">${say('To opis starszej wersji.')} <a href="${escapeHtml(await permalink(rows[0]))}">${say('Zobacz opis wersji {version}', { version: rows[0].version_name })}</a></p>`;
    }
  }
  const [topic] = await postTerms(post.id, TOPIC);
  const list = topic ? await articles(topic.id) : [];
  const at = list.findIndex((item) => item.id === post.id);
  const near = async (item: Post | undefined, label: string): Promise<string> =>
    item ? `<a href="${escapeHtml(await permalink(item))}"><small>${say(label)}</small>${escapeHtml(item.title)}</a>` : '<span></span>';
  const voted = asked('voted');
  return `<section class="hd hd-after">${notice}${versions}
    ${voted ? `<p class="hd-message is-ok" role="status" id="hd-vote">${voted === 'no' ? say('Dziękujemy. Poprawimy ten artykuł.') : say('Dziękujemy za opinię.')}</p>` : `<form class="hd-vote" id="hd-vote" method="post" action="/pressa/support/vote" data-plugin="support"><input type="hidden" name="post" value="${post.id}"><fieldset><legend>${say('Czy to pomogło?')}</legend><button name="good" value="1">${say('Tak')}</button> <button name="good" value="0" class="ghost">${say('Nie')}</button><details><summary>${say('Dodaj komentarz')}</summary><label>${say('Czego zabrakło?')}<textarea name="comment" rows="3" maxlength="1000"></textarea></label></details></fieldset></form>`}
    ${list.length > 1 ? `<nav class="hd-near" aria-label="${say('Sąsiednie artykuły')}">${await near(list[at - 1], 'Poprzedni')}${await near(list[at + 1], 'Następny')}</nav>` : ''}</section>`;
}

/* The assistant */
export interface Answer {
  text: string;
  sources: { title: string; url: string }[];
}
/** Articles for a whole question. A search wants every word, and a question is full of words no article has, so the words are also looked for one by one. */
export async function related(question: string, limit = 5): Promise<Post[]> {
  const find = async (text: string): Promise<Post[]> =>
    (await searchPosts(text, { perPage: limit * 2, filters: { type: ARTICLE } })).posts.filter(
      (post) => post.type === ARTICLE && !post.password,
    );
  const words = meaning(question.slice(0, 300), language())
    .filter((word) => word.length > 2)
    .slice(0, 8);
  const points = new Map<number, { post: Post; score: number }>();
  const add = (posts: Post[], weight: number): void =>
    posts.forEach((post, index) => {
      const known = points.get(post.id) ?? { post, score: 0 };
      known.score += weight + (posts.length - index) / posts.length;
      points.set(post.id, known);
    });
  if (words.length > 1) add(await find(words.join(' ')), words.length * 2);
  // A word found everywhere says little about the question.
  for (const word of words) {
    const posts = await find(word);
    add(posts, 1 / Math.max(1, posts.length / limit));
  }
  return [...points.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.post);
}
/** Looks for articles, asks the chosen service about them, and gives the answer with links. Null when the articles do not say. */
export async function answer(question: string): Promise<Answer | null> {
  const posts = await related(question);
  // A closed part is not for everybody, so the assistant may not know it either.
  const known = posts
    .map((post) => ({ id: post.id, title: post.title, text: plain(openText(post.closed ? openPart(post.content) : post.content)) }))
    .filter((item) => item.text.length > 40);
  const reply = await answerFrom(question, known, language());
  return (
    reply && {
      text: reply.text,
      sources: await Promise.all(
        reply.sources.map(async (id) => {
          const post = posts.find((item) => item.id === id)!;
          return { title: post.title, url: await permalink(post) };
        }),
      ),
    }
  );
}
export const askHtml = (): string =>
  settingsOf().assistant && isReady()
    ? `<section class="hd"><form class="hd-ask" method="post" action="/pressa/support/ask" data-hd-ask data-plugin="support"><label for="hd-question">${say('Zadaj pytanie')}</label><textarea id="hd-question" name="question" rows="2" maxlength="500" required></textarea><p class="hd-note">${say('Odpowiada program na podstawie artykułów z tej strony i może się pomylić. Nie wpisuj danych osobowych.')}</p>${trapHtml('support-ask')}<input type="hidden" name="language" value="${language()}"><button>${say('Zapytaj')}</button><div class="hd-answer" role="status"></div></form></section>`
    : currentVisit()?.user
      ? `<p class="hd-message">${say('Włącz asystenta w ustawieniach wtyczki i podaj klucz usługi AI.')}</p>`
      : '';

/* Requests */
const PROBLEMS = (): Record<string, string> => ({
  data: t('Uzupełnij temat, treść i poprawny e-mail.'),
  slow: t('Formularz był otwarty bardzo krótko albo bardzo długo. Wyślij go jeszcze raz.'),
  many: t('Za dużo prób naraz. Spróbuj ponownie za kilka minut.'),
  other: t('Coś poszło nie tak. Spróbuj jeszcze raz.'),
});
const problem = (): string => {
  const text = PROBLEMS()[asked('problem')];
  return text ? `<p class="hd-message" role="alert">${escapeHtml(text)}</p>` : '';
};
const input = (name: string, label: string, rest = '', value = ''): string =>
  `<label>${say(label)}<input name="${name}" maxlength="190" value="${escapeHtml(value)}" ${rest}></label>`;
/** Topics a visitor may choose from, each with the person who takes it, when one is set. */
export const topicRows = (): { name: string; keeper: number | null }[] => {
  const { topics } = settingsOf();
  const rows = Array.isArray(topics)
    ? topics.map((row: any) => ({ name: String(row?.name ?? '').trim(), keeper: Number(row?.keeper) || null }))
    : String(topics ?? '')
        .split('\n')
        .map((line) => ({ name: line.trim(), keeper: null }));
  return rows.filter((row) => row.name).slice(0, 40);
};
export const topicsOf = (): string[] => topicRows().map((row) => row.name);
/** Who takes requests about a topic; nobody once that person has left or lost the right. */
export async function keeperOf(topic: string): Promise<number | null> {
  const keeper = topicRows().find((row) => row.name === topic)?.keeper;
  return keeper && can((await findUser(keeper)) ?? null, 'support') ? keeper : null;
}
export async function ticketsHtml(page: Post | null): Promise<string> {
  const mark = asked('ticket');
  if (mark) {
    const ticket = await ticketBy(mark);
    return `<section class="hd" id="support">${ticket && ticket.status !== 'spam' ? await ticketHtml(ticket, page) : `<p class="hd-message">${say('Nie ma takiego zgłoszenia. Sprawdź, czy link jest cały.')}</p>`}</section>`;
  }
  const user = currentVisit()?.user;
  const mine = user
    ? await all<Ticket>(
        `SELECT k.* FROM {hd_tickets} k ${EXTRA} WHERE k.user_id = ? AND k.status <> 'spam' AND x.merged_into IS NULL ORDER BY k.updated_at DESC LIMIT 50`,
        user.id,
      )
    : [];
  const topics = topicsOf();
  return `<section class="hd" id="support">${asked('said') === 'sent' ? `<p class="hd-message is-ok" role="status">${say('Mamy Twoje zgłoszenie. Link do niego wysłaliśmy e-mailem.')}</p>` : ''}${problem()}
    ${mine.length ? `<h2>${say('Twoje zgłoszenia')}</h2><ul class="hd-results">${mine.map((ticket) => `<li><a href="?ticket=${escapeHtml(markOf(ticket.id))}#support">#${ticket.id} ${escapeHtml(ticket.subject)}</a><p>${escapeHtml(STATUS[ticket.status])}, ${moment(ticket.updated_at)}</p></li>`).join('')}</ul>` : ''}
    <form class="hd-form" method="post" action="/pressa/support/open" enctype="multipart/form-data" data-hd-suggest data-plugin="support"><fieldset><legend>${say('Napisz do nas')}</legend>${topics.length ? `<label>${say('Czego dotyczy')}<select name="topic">${topics.map((topic) => `<option value="${escapeHtml(topic)}">${escapeHtml(own(topic))}</option>`).join('')}</select></label>` : ''}${input('subject', 'Temat', 'required')}<div class="hd-found-box"><ul class="hd-found" aria-live="polite" data-title="${say('Może to pomoże od razu')}"></ul></div><label>${say('Opis')}<textarea name="text" rows="7" maxlength="20000" required></textarea></label><div class="hd-two">${input('name', 'Imię', 'autocomplete="name"', user?.name)}${input('email', 'E-mail', 'type="email" required autocomplete="email"', user?.email)}</div><label>${say('Załączniki (do 5, każdy do 15 MB)')}<input type="file" name="files" multiple></label></fieldset>${trapHtml('form')}<input type="hidden" name="page" value="${page?.id ?? 0}"><input type="hidden" name="language" value="${language()}"><button>${say('Wyślij zgłoszenie')}</button></form></section>`;
}
export const filesHtml = (files: { name: string; file: string }[], message: number, mark: string): string =>
  files.length
    ? `<ul class="hd-files">${files.map((file, index) => `<li><a href="/pressa/support/file?message=${message}&amp;at=${index}&amp;ticket=${escapeHtml(encodeURIComponent(mark))}">${escapeHtml(file.name)}</a></li>`).join('')}</ul>`
    : '';
async function ticketHtml(ticket: Ticket, page: Post | null): Promise<string> {
  const mark = markOf(ticket.id);
  const entries = await entriesOf(ticket.id, false);
  const hidden = `<input type="hidden" name="ticket" value="${escapeHtml(mark)}"><input type="hidden" name="page" value="${page?.id ?? 0}">`;
  return `${asked('said') ? `<p class="hd-message is-ok" role="status">${say('Zapisane.')}</p>` : ''}${problem()}<h2>${escapeHtml(ticket.subject)}</h2><p>#${ticket.id}. ${say('Stan')}: <strong>${ticket.status === 'waiting' ? say('Czekamy na Twoją odpowiedź') : escapeHtml(STATUS[ticket.status])}</strong></p>
    <ol class="hd-talk">${entries.map((entry) => `<li class="is-${entry.kind}"><p><strong>${escapeHtml(entry.author)}</strong> <small>${moment(entry.created_at)}</small></p><div>${htmlOf(entry.text)}</div>${filesHtml(entry.files, entry.id, mark)}</li>`).join('')}</ol>
    <form class="hd-form" method="post" action="/pressa/support/reply" enctype="multipart/form-data" data-plugin="support"><label>${say('Twoja wiadomość')}<textarea name="text" rows="5" maxlength="20000" required></textarea></label><label>${say('Załączniki (do 5, każdy do 15 MB)')}<input type="file" name="files" multiple></label>${hidden}<button>${say('Wyślij')}</button></form>
    ${ticket.status === 'solved' ? (ticket.rating === null ? `<form class="hd-vote" method="post" action="/pressa/support/rate" data-plugin="support">${hidden}<fieldset><legend>${say('Jak oceniasz naszą pomoc?')}</legend><label>${say('Chcesz coś dodać?')}<textarea name="opinion" rows="3" maxlength="1000"></textarea></label><button name="good" value="1">${say('Dobrze')}</button> <button name="good" value="0" class="ghost">${say('Słabo')}</button></fieldset></form>` : '') : `<form method="post" action="/pressa/support/close" data-plugin="support">${hidden}<button class="ghost">${say('Sprawa załatwiona')}</button></form>`}`;
}

/* State of services */
const barHtml = ({ days, share }: Health): string =>
  share === null
    ? ''
    : `<div class="hd-days" role="img" aria-label="${say('Działało przez {share}% sprawdzeń w ostatnich 90 dniach', { share: (share * 100).toFixed(2) })}">${days.map((day) => `<i class="${day.share === null ? '' : day.share > 0.995 ? 'is-good' : day.share > 0.95 ? 'is-slow' : 'is-bad'}" title="${escapeHtml(formatDate(`${day.day}T12:00:00.000Z`, { dateStyle: 'medium' }))}${day.share === null ? '' : `: ${(day.share * 100).toFixed(1)}%`}"></i>`).join('')}</div><p class="hd-note">${say('{share}% w ostatnich 90 dniach', { share: (share * 100).toFixed(2) })}</p>`;
const incidentHtml = (one: Incident): string =>
  `<article class="hd-incident"><h3>${escapeHtml(t(one.title))}</h3><p>${escapeHtml(IMPACT[one.impact])}${one.services.length ? `: ${escapeHtml(one.services.map((name) => t(name)).join(', '))}` : ''}. <strong>${escapeHtml(STATE[one.state])}</strong></p><ol>${[
    ...one.updates,
  ]
    .reverse()
    .map((update) => `<li><small>${moment(update.at)}, ${escapeHtml(STATE[update.state])}</small><br>${htmlOf(t(update.text))}</li>`)
    .join('')}</ol></article>`;
export async function statusHtml(page: Post | null = null): Promise<string> {
  const { services, incidents } = await health();
  const watch = settingsOf().watch
    ? `<form class="hd-form" id="hd-watch" method="post" action="/pressa/support/watch" data-plugin="support">${asked('said') === 'watch' ? `<p class="hd-message is-ok" role="status">${say('Sprawdź pocztę i kliknij link w wiadomości, aby potwierdzić.')}</p>` : problem()}<div class="hd-search"><input type="email" name="email" required maxlength="190" autocomplete="email" placeholder="${say('E-mail')}" aria-label="${say('E-mail')}"><button>${say('Powiadom mnie o awariach')}</button></div>${trapHtml('support-watch')}<input type="hidden" name="page" value="${page?.id ?? 0}"><input type="hidden" name="language" value="${language()}"></form>`
    : '';
  if (!services.length && !incidents.length)
    return currentVisit()?.user ? `<p class="hd-message">${say('Dodaj usługi w ustawieniach wtyczki.')}</p>` : '';
  const going = incidents.filter((one) => !one.ended_at && Date.parse(one.started_at) <= Date.now());
  const planned = incidents.filter((one) => !one.ended_at && Date.parse(one.started_at) > Date.now());
  const past = incidents.filter((one) => one.ended_at);
  const fine = services.every((service) => service.state === 'ok') && !going.length;
  return `<section class="hd hd-status"><p class="hd-message${fine ? ' is-ok' : ''}" role="status"><strong>${fine ? say('Wszystko działa.') : say('Mamy problem i nad nim pracujemy.')}</strong></p>${going.map(incidentHtml).join('')}
    <ul class="hd-services">${services.map((service) => `<li><p><strong>${escapeHtml(t(service.name))}</strong> <span class="is-${service.state === 'ok' ? 'good' : service.state === 'down' ? 'bad' : 'slow'}">${service.state === 'ok' ? say('Działa') : escapeHtml(IMPACT[service.state])}</span></p>${barHtml(service)}</li>`).join('')}</ul>
    ${planned.length ? `<h2>${say('Zaplanowane')}</h2>${planned.map((one) => `<p>${moment(one.started_at)}</p>${incidentHtml(one)}`).join('')}` : ''}${past.length ? `<h2>${say('Ostatnie 30 dni')}</h2>${past.map(incidentHtml).join('')}` : ''}${watch}</section>`;
}

/* Changes of a product */
export async function changesHtml(count: number): Promise<string> {
  const posts = await all<Post>(
    "SELECT * FROM {posts} WHERE type = ? AND status = 'publish' AND language IN (?, '') ORDER BY published_at DESC LIMIT ?",
    CHANGE,
    language(),
    count,
  );
  const items = await Promise.all(
    posts.map(async (post) => {
      const fields = await meta(post.id);
      return `<li><p><small>${escapeHtml(formatDate(post.published_at ?? post.created_at, { dateStyle: 'long' }))}</small></p><h3><a href="${escapeHtml(await permalink(post))}">${fields.hd_version ? `${escapeHtml(fields.hd_version)}: ` : ''}${escapeHtml(post.title)}</a></h3>${changeHtml(fields)}</li>`;
    }),
  );
  return items.length ? `<ol class="hd-changes">${items.join('')}</ol>` : '';
}
export function changeHtml(fields: Record<string, any>): string {
  const part = (name: string, label: string): string => {
    const lines = String(fields[name] ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    return lines.length ? `<h4>${say(label)}</h4><ul>${lines.map((line) => `<li>${escapeHtml(t(line))}</li>`).join('')}</ul>` : '';
  };
  return `${part('hd_new', 'Nowe')}${part('hd_better', 'Lepsze')}${part('hd_fixed', 'Naprawione')}`;
}
