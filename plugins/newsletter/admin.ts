import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { jobList } from '@/admin/jobs';
import { all, count, insert, now, run } from '@/core/db';
import { isLanguage, LANGUAGES, mainLanguage, siteLanguages, t } from '@/core/i18n';
import { sendLetter } from '@/core/mail';
import { isActive, type PluginApi } from '@/core/plugins';
import { findPost, formatDate, translationOf, type Post } from '@/core/posts';
import { option } from '@/core/options';
import { listJobs } from '@/core/queue';
import { escapeHtml, slugify } from '@/core/util';
import { formNames } from '../webhooks/rules';
import {
  AUTO,
  compose,
  fill,
  findIssue,
  hitsOf,
  ISSUE_STATUS,
  issuePage,
  issues,
  LEFT,
  pause,
  PER_PAGE,
  planIssue,
  resume,
  settingsOf,
  TYPE,
  type Issue,
} from './issues';
import { PROGRAMS } from './letter';
import { noteLists } from './lists';
import { reportsUrl } from './reports';
import { countAudience, hasShop, type Who } from './who';
import {
  activeCount,
  confirm,
  consentOf,
  EMAIL,
  findPerson,
  leave,
  lists,
  listsOf,
  peopleRows,
  personByEmail,
  restore,
  setLists,
  signUp,
  STATUS,
  type Person,
  type Status,
} from './people';

const e = escapeHtml;
const when = (at: string | null): string => (at ? formatDate(at, { dateStyle: 'medium', timeStyle: 'short' }) : '-');
const field = (id: string, label: string, name: string, more = '', value = '', help = ''): string =>
  `<div><label class="label" for="${id}">${label}</label><input id="${id}" name="${name}" value="${e(value)}" ${more}>${help ? `<small class="muted">${help}</small>` : ''}</div>`;
/** What cannot be taken back is asked about first. */
const QUESTIONS: Record<string, string> = {
  drop: 'Reszta osób nie dostanie tego listu i nie da się tego cofnąć. Na pewno?',
  forget: 'Usunąć wszystko o tej osobie? Bez śladu po wypisie może ją zapisać na nowo następny import.',
  'list-off': 'Usunąć tę listę? Osoby zostaną, ale nie będzie wiadomo, kto na niej był.',
  leave: 'Wypisać tę osobę ze wszystkiego? Wróci tylko wtedy, gdy zapisze się sama.',
};
const act = (action: string, id: number, label: string, look = '', more = ''): string =>
  `<form method="post" class="inline"><input type="hidden" name="_action" value="${action}"><input type="hidden" name="id" value="${id}">${more}<button${look}${QUESTIONS[action] ? ` data-confirm-text="${e(t(QUESTIONS[action]))}"` : ''}>${label}</button></form>`;
/** Products and forms a letter may depend on. */
const productNames = async (): Promise<[string, string][]> =>
  hasShop()
    ? (
        await all<{ id: number; title: string }>(
          "SELECT id, title FROM {posts} WHERE type = 'product' AND status = 'publish' ORDER BY title LIMIT 500",
        )
      ).map((row) => [String(row.id), row.title])
    : [];
const select = (id: string, label: string, name: string, options: [string, string][], chosen = ''): string =>
  `<div><label class="label" for="${id}">${label}</label><select id="${id}" name="${name}">${options.map(([value, text]) => `<option value="${e(value)}"${value === chosen ? ' selected' : ''}>${e(text)}</option>`).join('')}</select></div>`;
/** Conditions that narrow the chosen lists down. */
async function whoHtml(post: Post): Promise<string> {
  const products = await productNames();
  const languages = siteLanguages();
  const others = languages.length > 1 ? (await translations(post)).map((one) => LANGUAGES[one.language!] ?? one.language!) : [];
  return `<details class="panel"><summary>${t('Tylko część osób z tych list')}</summary><div class="fields">${select(
    'i_reads',
    t('Czytanie i staż'),
    'reads',
    [
      ['', t('Wszyscy')],
      ['opened', t('Otworzyli list w tym czasie')],
      ['clicked', t('Kliknęli w liście w tym czasie')],
      ['silent', t('Dostawali listy i żadnego nie otworzyli')],
      ['fresh', t('Zapisali się w tym czasie')],
      ['old', t('Zapisali się wcześniej')],
    ],
  )}${field('i_days', t('Ten czas w dniach'), 'days', 'type="number" min="1" max="3650"', '90', t('Czytanie znamy tylko u osób, które się na to zgodziły.'))}${
    hasShop()
      ? `${select('i_buys', t('Zakupy w sklepie'), 'buys', [
          ['', t('Bez znaczenia')],
          ['bought', t('Kupili')],
          ['not', t('Nie kupili')],
          ['never', t('Nigdy nie kupili')],
        ])}${field('i_since', t('W ilu ostatnich dniach'), 'since', 'type="number" min="0" max="3650"', '0', t('0: kiedykolwiek.'))}${select('i_product', t('Ten produkt'), 'product', [['', t('Dowolny')], ...products])}${field('i_least', t('Za co najmniej'), 'least', 'type="number" min="0" step="0.01"')}`
      : ''
  }${
    languages.length > 1
      ? select('i_language', t('Język osoby'), 'language', [
          ['', t('Każdy')],
          ...languages.map((code): [string, string] => [code, LANGUAGES[code] ?? code]),
          ...(others.length
            ? [['own', t('Każdemu w jego języku ({languages})', { languages: others.join(', ') })] as [string, string]]
            : []),
        ])
      : ''
  }</div></details>`;
}
const translations = async (post: Post): Promise<Post[]> =>
  (await Promise.all(siteLanguages().map((code) => translationOf(post, code)))).filter(
    (one): one is Post => !!one && one.id !== post.id && one.status !== 'trash' && !!one.language,
  );
const whoOf = (form: FormData): Who => {
  const number = (name: string): number => Math.max(0, Number(String(form.get(name) ?? '').replace(',', '.')) || 0);
  const pick = <T extends string>(name: string, among: readonly T[]): T | undefined => among.find((one) => one === form.get(name));
  const language = String(form.get('language') ?? '');
  const reads = pick('reads', ['opened', 'clicked', 'silent', 'fresh', 'old'] as const);
  const buys = hasShop() ? pick('buys', ['bought', 'not', 'never'] as const) : undefined;
  return {
    ...(reads ? { reads, days: Math.trunc(number('days')) || 90 } : {}),
    ...(buys
      ? { buys, since: Math.trunc(number('since')), product: Math.trunc(number('product')), least: Math.round(number('least') * 100) }
      : {}),
    ...(isLanguage(language) ? { language } : {}),
  };
};
const ticks = async (chosen: number[] = []): Promise<string> => {
  const all_ = await lists();
  return (
    await Promise.all(
      all_.map(
        async (one) =>
          `<label class="check"><input type="checkbox" name="lists" value="${one.id}"${chosen.includes(one.id) || all_.length === 1 ? ' checked' : ''}> ${e(one.name)} <small class="muted">(${await activeCount(one.id)})</small></label>`,
      ),
    )
  ).join('');
};
const rate = (part: number, whole: number): string =>
  whole ? `${((part * 100) / whole).toLocaleString(undefined, { maximumFractionDigits: 1 })}%` : '-';

async function issueScreen(issue: Issue): Promise<string> {
  const rows = await all<{ version: number; status: string; n: number; opened: number; clicked: number }>(
    'SELECT version, status, COUNT(*) AS n, COUNT(opened_at) AS opened, COUNT(clicked_at) AS clicked FROM {nl_sends} WHERE issue_id = ? GROUP BY version, status',
    issue.id,
  );
  const sum = (names: string[], version?: number): number =>
    rows
      .filter((row) => names.includes(row.status) && (version === undefined || Number(row.version) === version))
      .reduce((all_, row) => all_ + Number(row.n), 0);
  const hits = await hitsOf(issue.id);
  const count_ = (test: (link: number) => boolean, version?: number): number =>
    hits.filter((one) => test(one.link) && (version === undefined || one.version === version)).reduce((all_, one) => all_ + one.hits, 0);
  const gone = count_((link) => link === LEFT);
  const [sent, left, back] = [sum(['sent', 'spam', 'bounced']), sum(['wait', 'busy']), sum(['failed', 'bounced'])];
  const line = (label: string, value: string): string => `<tr><th scope="row">${label}</th><td>${value}</td></tr>`;
  const errors = await all<{ email: string | null; error: string }>(
    "SELECT p.email, s.error FROM {nl_sends} s LEFT JOIN {nl_people} p ON p.id = s.person_id WHERE s.issue_id = ? AND s.status IN ('failed', 'bounced') ORDER BY s.id DESC LIMIT 30",
    issue.id,
  );
  return `<p><a href="?">${t('Wszystkie wysyłki')}</a></p><h2>${e(issue.subject)}</h2>${issue.note ? `<p class="notice warning">${e(issue.note)}</p>` : ''}<div class="table-wrap"><table class="list"><tbody>${line(t('Stan'), e(ISSUE_STATUS[issue.status]))}${line(t('Początek'), when(issue.starts_at))}${line(t('Wysłane'), String(sent))}${line(t('Czekają'), String(left))}${line(t('Wróciły'), `${back} (${rate(back, sent + back)})`)}${line(t('Zgłoszenia spamu'), String(sum(['spam'])))}${line(
    t('Otwarcia, razem'),
    `${count_((link) => link === -1)} (${rate(
      count_((link) => link === -1),
      sent,
    )})`,
  )}${line(
    t('Kliknięcia, razem'),
    `${count_((link) => link >= 0)} (${rate(
      count_((link) => link >= 0),
      sent,
    )})`,
  )}${line(t('Wypisali się z tego listu'), `${gone} (${rate(gone, sent)})`)}</tbody></table></div><p class="muted">${t('Sumy obejmują powtórzenia. Część programów otwiera listy sama, więc kliknięcia mówią więcej niż otwarcia.')}</p>
    ${
      issue.second
        ? `<h2>${t('Dwa tematy')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Temat')}</th><th>${t('Wysłane')}</th><th>${t('Otwarcia wiadomości')}</th><th>${t('Kliknięcia')}</th></tr></thead><tbody>${[
            issue.subject,
            issue.second,
          ]
            .map((subject, version) => {
              const mine = sum(['sent', 'spam', 'bounced'], version);
              return `<tr><td>${e(subject)}${issue.picked_at && issue.winner === version ? ` <strong>${t('lepszy')}</strong>` : ''}</td><td class="num">${mine}</td><td class="num">${rate(
                count_((link) => link === -1, version),
                mine,
              )}</td><td class="num">${rate(
                count_((link) => link >= 0, version),
                mine,
              )}</td></tr>`;
            })
            .join('')}</tbody></table></div>`
        : ''
    }
    ${
      issue.links.length
        ? `<h2>${t('Odnośniki')}</h2><div class="table-wrap"><table class="list"><tbody>${issue.links
            .map((link, index) => ({ link, hits: count_((one) => one === index) }))
            .sort((a, b) => b.hits - a.hits)
            .map(
              (one) =>
                `<tr><td><a href="${e(one.link)}" rel="noopener" target="_blank">${e(one.link.slice(0, 120))}</a></td><td class="num">${one.hits}</td></tr>`,
            )
            .join('')}</tbody></table></div>`
        : ''
    }
    ${errors.length ? `<h2>${t('Nie doszły')}</h2><div class="table-wrap"><table class="list"><tbody>${errors.map((row) => `<tr><td>${e(row.email ?? '-')}</td><td>${e(row.error)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <div class="inline">${['waiting', 'sending', 'testing'].includes(issue.status) ? act('pause', issue.id, t('Wstrzymaj')) : ''}${issue.status === 'paused' ? act('resume', issue.id, t('Wznów'), ' class="primary"') : ''}${issue.status !== 'done' ? act('drop', issue.id, t('Odwołaj resztę'), ' class="danger"') : ''}</div>`;
}
async function prepareScreen(post: Post): Promise<string> {
  const { html, text, links } = await compose(post);
  const me = { id: 0, name: 'Ola', track: 0, language: mainLanguage() };
  const letter = await fill({ id: 0, html, text, links, subject: post.title, second: '' }, me, 0);
  const frames = Object.entries(PROGRAMS)
    .filter(([key]) => key !== 'plain')
    .map(([, program]) => ({
      label: program.dark ? `${program.label}, ${t('ciemny')}` : program.label,
      width: program.width,
      html: program.change(letter.html),
    }));
  frames.push({ label: t('Bez obrazów'), width: 700, html: PROGRAMS.plain.change(letter.html) });
  const heavy = Buffer.byteLength(letter.html);
  return `<p><a href="?">${t('Wszystkie wysyłki')}</a></p><h2>${e(post.title)}</h2>${heavy > 100_000 ? `<p class="notice warning">${t('List waży {size} kB. Gmail obcina listy powyżej 102 kB, razem z linkiem do wypisania. Skróć go.', { size: Math.round(heavy / 1024) })}</p>` : ''}
    <form method="post" class="panel"><input type="hidden" name="post" value="${post.id}"><input type="hidden" name="key" value="${post.id}-${post.version}-${Date.now()}"><h2>${t('Wyślij')}</h2><div><span class="label">${t('Odbiorcy wydania')}</span>${(await ticks()) || `<p>${t('Najpierw utwórz listę na ekranie Odbiorcy.')}</p>`}</div>${await whoHtml(post)}<div class="fields">${field('i_at', t('Kiedy'), 'at', 'type="datetime-local"', '', t('Puste: od razu.'))}${field('i_second', t('Drugi temat do porównania'), 'second', 'maxlength="300"', '', t('Część osób dostanie jeden temat, część drugi, a reszta lepszy z nich.'))}${field('i_share', t('Ile osób na każdy temat (%)'), 'share', 'type="number" min="5" max="50"', '15')}${field('i_hours', t('Ile godzin czekać na wynik'), 'hours', 'type="number" min="1" max="72"', '4')}${settingsOf().utm === false ? '' : field('i_utm', t('Nazwa kampanii (UTM)'), 'utm', 'maxlength="80"', post.slug, t('Puste: linki bez oznaczenia.'))}</div><label class="check"><input type="checkbox" name="best" value="1"> ${t('Do każdego o porze, w której czyta')}</label><div class="form-foot"><button name="_action" value="send" class="primary">${t('Zaplanuj wysyłkę')}</button><button name="_action" value="count" formnovalidate>${t('Policz osoby')}</button><input type="email" name="to" value="${e(option('admin_email'))}" aria-label="${t('Adres do próby')}"><button name="_action" value="try" formnovalidate>${t('Wyślij próbę')}</button></div></form>
    <h2>${t('Podgląd')}</h2><p class="muted">${t('Tak list pokażą najczęstsze programy. To przybliżenie, więc wyślij też próbę do siebie.')}</p>${frames.map((one) => `<details class="panel"${one === frames[0] ? ' open' : ''}><summary>${e(one.label)}</summary><iframe sandbox title="${e(one.label)}" srcdoc="${e(one.html)}" style="width:${one.width}px;max-width:100%;height:640px;border:1px solid var(--line);background:#fff"></iframe></details>`).join('')}<details class="panel"><summary>${t('Wersja tekstowa')}</summary><pre style="white-space:pre-wrap">${e(letter.text)}</pre></details>`;
}
async function issuesScreen(params: URLSearchParams): Promise<string> {
  const one = params.get('id') ? await findIssue(Number(params.get('id'))) : null;
  if (one) return issueScreen(one);
  const post = params.get('post') ? await findPost(Number(params.get('post'))) : null;
  if (post) return prepareScreen(post);
  const page = Math.max(1, Math.trunc(Number(params.get('page'))) || 1);
  const list = await issuePage(page);
  const total = await count("SELECT COUNT(*) FROM {nl_issues} WHERE kind NOT IN ('welcome', 'auto')");
  const forms = isActive('forms') ? Object.entries(formNames()) : [];
  const products = await productNames();
  const letters = await all<Post>("SELECT * FROM {posts} WHERE type = ? AND status <> 'trash' ORDER BY updated_at DESC LIMIT 50", TYPE);
  const counts = new Map(
    (
      await all<{ issue_id: number; n: number }>(
        "SELECT issue_id, COUNT(*) AS n FROM {nl_sends} WHERE status IN ('sent', 'spam', 'bounced') GROUP BY issue_id",
      )
    ).map((row) => [Number(row.issue_id), Number(row.n)]),
  );
  const alone = await issues("kind IN ('welcome', 'auto')");
  const about = (row: Issue): string => {
    const what = row.data.what && (Object.fromEntries([...forms, ...products])[row.data.what] ?? row.data.what);
    return `${AUTO[row.data.event || 'joined'] ?? ''}${what ? `: ${what}` : ''}, ${t('dni później: {count}', { count: row.data.days ?? 0 })}`;
  };
  const isAlone = (row: Issue): boolean => row.kind === 'welcome' || row.kind === 'auto';
  // Leaving is counted for each letter, so the owner sees which one tired people.
  const gone = new Map(
    (
      await all<{ issue_id: number; n: number }>('SELECT issue_id, SUM(hits) AS n FROM {nl_hits} WHERE link = ? GROUP BY issue_id', LEFT)
    ).map((row) => [Number(row.issue_id), Number(row.n)]),
  );
  const table = (rows: Issue[]): string =>
    `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Temat')}</th><th>${t('Stan')}</th><th>${t('Kiedy')}</th><th>${t('Wysłane')}</th><th>${t('Wypisy')}</th></tr></thead><tbody>${rows.map((row) => `<tr><td><a href="?id=${row.id}">${e(row.subject)}</a>${row.note ? `<br><small class="danger">${e(row.note)}</small>` : ''}</td><td>${isAlone(row) && row.status === 'sending' ? t('Działa') : e(ISSUE_STATUS[row.status])}</td><td>${isAlone(row) ? e(about(row)) : when(row.starts_at)}</td><td class="num">${counts.get(row.id) ?? 0}</td><td class="num">${gone.get(row.id) ?? 0}</td></tr>`).join('')}</tbody></table></div>`;
  return `<p><a class="button primary" href="/admin/content/${TYPE}/new">${t('Napisz list')}</a></p>${letters.length ? `<h2>${t('Listy do wysłania')}</h2><div class="table-wrap"><table class="list"><tbody>${letters.map((letter) => `<tr><td><a href="/admin/content/${TYPE}/${letter.id}">${e(letter.title || t('(bez tytułu)'))}</a></td><td>${when(letter.updated_at)}</td><td><a class="button" href="?post=${letter.id}">${t('Podgląd i wysyłka')}</a></td></tr>`).join('')}</tbody></table></div>` : ''}
    <h2>${t('Wysyłki')}</h2>${list.length ? table(list) : `<div class="panel empty">${t('Nic jeszcze nie wysłano.')}</div>`}${total > PER_PAGE ? `<nav class="pager" aria-label="${t('Strony')}">${page > 1 ? `<a href="?page=${page - 1}">${t('Poprzednia')}</a>` : ''}<span>${t('Strona {page} z {pages}', { page, pages: Math.ceil(total / PER_PAGE) })}</span>${total > page * PER_PAGE ? `<a href="?page=${page + 1}">${t('Następna')}</a>` : ''}</nav>` : ''}
    <h2>${t('Listy wysyłane same')}</h2><p class="muted">${t('Idą do osób, które są na wybranych listach, gdy coś zrobią na stronie.')}</p>${alone.length ? table(alone.sort((a, b) => (a.data.event ?? '').localeCompare(b.data.event ?? '') || (a.data.days ?? 0) - (b.data.days ?? 0))) : ''}${letters.length ? `<form method="post" class="panel"><div class="fields"><div><label class="label" for="w_post">${t('List')}</label><select id="w_post" name="post">${letters.map((letter) => `<option value="${letter.id}">${e(letter.title)}</option>`).join('')}</select></div>${select('w_event', t('Po czym'), 'event', Object.entries(AUTO))}${field('w_days', t('Ile dni później'), 'days', 'type="number" min="0" max="365" required', '0')}${forms.length ? select('w_form', t('Przy zgłoszeniu: który formularz'), 'form', [['', t('Dowolny')], ...forms]) : ''}${products.length ? select('w_product', t('Przy zamówieniu: który produkt'), 'product', [['', t('Dowolny')], ...products]) : ''}</div><label class="check"><input type="checkbox" name="again" value="1"> ${t('Za każdym razem, a nie tylko za pierwszym')}</label><div><span class="label">${t('Odbiorcy wydania')}</span>${await ticks()}</div><div class="form-foot"><button name="_action" value="welcome" class="primary">${t('Dodaj')}</button></div></form>` : `<p class="muted">${t('Najpierw napisz list.')}</p>`}`;
}

async function peopleScreen(params: URLSearchParams): Promise<string> {
  const groups = await lists();
  const one = params.get('id') ? await findPerson(Number(params.get('id'))) : null;
  if (one) {
    const consent = consentOf(one);
    const sends = await all<{ subject: string; status: string; sent_at: string | null; error: string }>(
      'SELECT i.subject, s.status, s.sent_at, s.error FROM {nl_sends} s JOIN {nl_issues} i ON i.id = s.issue_id WHERE s.person_id = ? ORDER BY s.id DESC LIMIT 50',
      one.id,
    );
    const line = (label: string, value: string): string => (value ? `<tr><th scope="row">${label}</th><td>${value}</td></tr>` : '');
    return `<p><a href="?">${t('Wszyscy odbiorcy')}</a></p><h2>${e(one.email)}</h2><div class="table-wrap"><table class="list"><tbody>${line(t('Stan'), e(STATUS[one.status]))}${line(t('Imię'), e(one.name))}${line(t('Źródło'), e(one.source))}${line(t('Zapis'), when(one.created_at))}${line(t('Potwierdzenie'), when(one.confirmed_at))}${line(t('Treść zgody'), e(consent.text ?? ''))}${line(t('Wypis'), one.left_at ? when(one.left_at) : '')}${line(t('Liczenie po nazwisku'), one.track ? t('zgoda') : t('brak zgody'))}</tbody></table></div><form method="post" class="panel"><input type="hidden" name="id" value="${one.id}"><span class="label">${t('Listy odbiorców')}</span>${await ticks(await listsOf(one.id))}<div class="form-foot"><button name="_action" value="lists" class="primary">${t('Zapisz')}</button></div></form><div class="inline">${one.status === 'active' ? act('leave', one.id, t('Wypisz')) : ''}${one.status === 'bounced' ? act('back', one.id, t('Adres znowu działa')) : ''}${act('forget', one.id, t('Usuń wszystkie dane'), ' class="danger"')}</div>${sends.length ? `<h2>${t('Listy do tej osoby')}</h2><div class="table-wrap"><table class="list"><tbody>${sends.map((row) => `<tr><td>${e(row.subject)}</td><td>${when(row.sent_at)}</td><td>${e(row.error)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
  }
  const status = (Object.keys(STATUS) as Status[]).find((name) => name === params.get('status')) ?? 'active';
  const list = Number(params.get('list')) || 0;
  const search = (params.get('q') ?? '').trim().toLowerCase();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const where = [
    'p.status = ?',
    ...(list ? ['p.id IN (SELECT person_id FROM {nl_links} WHERE list_id = ?)'] : []),
    ...(search ? ['(LOWER(p.email) LIKE ? OR LOWER(p.name) LIKE ?)'] : []),
  ].join(' AND ');
  const values = [status, ...(list ? [list] : []), ...(search ? [`%${search}%`, `%${search}%`] : [])];
  const [rows, total] = [
    await all<Person>(`SELECT p.* FROM {nl_people} p WHERE ${where} ORDER BY p.id DESC LIMIT 100 OFFSET ?`, ...values, (page - 1) * 100),
    await count(`SELECT COUNT(*) FROM {nl_people} p WHERE ${where}`, ...values),
  ];
  const link = (more: Record<string, string | number>): string =>
    `?${new URLSearchParams(
      Object.entries({ status, list, q: search, ...more })
        .filter(([, value]) => value)
        .map(([name, value]) => [name, String(value)]),
    )}`;
  const jobs = jobList(
    (await listJobs('newsletter', 1)).filter((job) => job.status !== 'done' || Date.now() - Date.parse(job.updated_at) < 864e5),
  );
  return `${jobs}<nav class="tabs">${(Object.keys(STATUS) as Status[]).map((name) => `<a href="${link({ status: name, page: 0 })}"${status === name ? ' aria-current="page"' : ''}>${e(STATUS[name])}</a>`).join('')}</nav><form method="get" class="inline"><input type="hidden" name="status" value="${status}"><select name="list" aria-label="${t('Lista')}"><option value="">${t('Wszystkie listy')}</option>${groups.map((group) => `<option value="${group.id}"${group.id === list ? ' selected' : ''}>${e(group.name)}</option>`).join('')}</select><input type="search" name="q" value="${e(search)}" placeholder="${t('E-mail lub imię')}" aria-label="${t('Szukaj')}"><button>${t('Pokaż')}</button> <a class="button" data-sure href="/pressa/newsletter/export?status=${status}&amp;list=${list}">${t('Pobierz CSV')}</a></form>
    ${rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('E-mail')}</th><th>${t('Imię')}</th><th>${t('Źródło')}</th><th>${t('Zapis')}</th></tr></thead><tbody>${rows.map((row) => `<tr><td><a href="?id=${row.id}">${e(row.email)}</a></td><td>${e(row.name)}</td><td>${e(row.source)}</td><td>${when(row.created_at)}</td></tr>`).join('')}</tbody></table></div>${total > page * 100 || page > 1 ? `<p>${page > 1 ? `<a href="${link({ page: page - 1 })}">${t('Poprzednia')}</a> ` : ''}${total > page * 100 ? `<a href="${link({ page: page + 1 })}">${t('Następna')}</a>` : ''}</p>` : ''}` : `<div class="panel empty">${t('Nikogo tu nie ma.')}</div>`}
    <section class="panel"><h2>${t('Listy, które wracają')}</h2><p class="muted">${t('Wklej ten adres w swojej usłudze pocztowej jako webhook dla odbić i zgłoszeń spamu. Rozumie Brevo, Mailgun, Postmark, Resend, SendGrid, Mailjet i Amazon SES.')}</p><input readonly value="${e(reportsUrl())}" aria-label="${t('Adres powiadomień')}"></section>
    <section class="panel"><h2>${t('Listy odbiorców')}</h2>${groups.length ? `<div class="table-wrap"><table class="list"><tbody>${(await Promise.all(groups.map(async (group) => `<tr><td>${e(group.name)}<br><small class="muted">${e(group.about)}</small></td><td>${Number(group.open) ? t('można się zapisać') : t('tylko Ty dodajesz')}</td><td class="num">${await activeCount(group.id)}</td><td>${act('list-off', group.id, t('Usuń'), ' class="danger"')}</td></tr>`))).join('')}</tbody></table></div>` : ''}<form method="post"><div class="fields">${field('l_name', t('Nazwa listy'), 'name', 'required maxlength="200"')}${field('l_about', t('Co się na niej dostaje'), 'about', 'maxlength="300"')}</div><label class="check"><input type="checkbox" name="open" value="1" checked> ${t('Pokazuj w formularzu zapisu')}</label><div class="form-foot"><button name="_action" value="list" class="primary">${t('Dodaj listę')}</button></div></form></section>
    ${
      groups.length
        ? `<form method="post" enctype="multipart/form-data" class="panel"><h2>${t('Import')}</h2><p class="muted">${t('Plik CSV z Mailchimpa, MailPoet albo arkusza z kolumną e-mail. Osoby wypisane zostają wypisane. Wczytuj tylko tych, którzy zgodzili się na listy.')}</p><div class="fields"><div><label class="label" for="m_file">${t('Plik CSV')}</label><input type="file" id="m_file" name="file" accept=".csv,text/csv" required></div><div><label class="label" for="m_as">${t('Kim są te osoby')}</label><select id="m_as" name="as"><option value="">${t('Tak jak w pliku')}</option><option value="active">${t('Zapisani')}</option><option value="out">${t('Wypisani')}</option><option value="bounced">${t('Adresy, które nie działają')}</option></select></div></div><div><span class="label">${t('Na które listy')}</span>${await ticks()}</div><div class="form-foot"><button name="_action" value="import" class="primary">${t('Wczytaj')}</button></div></form>
    <form method="post" class="panel"><h2>${t('Dodaj osobę')}</h2><div class="fields">${field('a_email', t('E-mail'), 'email', 'type="email" required')}${field('a_name', t('Imię'), 'name')}${field('a_consent', t('Skąd masz zgodę'), 'consent', 'required maxlength="500"')}</div><div>${await ticks()}</div><div class="form-foot"><button name="_action" value="add" class="primary">${t('Dodaj')}</button></div></form>`
        : ''
    }`;
}

export function addScreens(api: PluginApi): void {
  const read = (form: FormData, name: string, most = 300): string =>
    String(form.get(name) ?? '')
      .trim()
      .slice(0, most);
  const chosen = (form: FormData): number[] =>
    form
      .getAll('lists')
      .map(Number)
      .filter((one) => one > 0);
  const letterOf = async (form: FormData): Promise<Post> => {
    const post = await findPost(Number(form.get('post')));
    if (post?.type !== TYPE) throw new Error('Wybierz list.');
    return post;
  };
  const moment = (text: string): string => {
    if (!text) return now();
    const zone = option('timezone');
    const guess = Date.parse(`${text}:00Z`);
    const shift = Date.parse(`${new Date(guess).toLocaleString('sv-SE', { timeZone: zone }).replace(' ', 'T')}Z`) - guess;
    if (!Number.isFinite(guess)) throw new Error('Podaj poprawną datę.');
    return new Date(guess - shift).toISOString();
  };
  api.addScreen({
    slug: 'issues',
    label: 'Newsletter',
    icon: 'mail',
    capability: 'newsletter',
    group: 'reach',
    render: ({ params }) => issuesScreen(params),
    actions: {
      send: async (form) => {
        const number = (name: string, least: number, most: number): number =>
          Math.min(most, Math.max(least, Math.trunc(Number(form.get(name))) || least));
        const post = await letterOf(form);
        const own = form.get('language') === 'own' ? await translations(post) : [];
        const send = (letter: Post, who: Who, mark = ''): Promise<Issue> =>
          planIssue(
            `issue:${read(form, 'key', 60)}${mark}`,
            letter,
            {
              lists: chosen(form),
              best: form.has('best'),
              share: number('share', 5, 50),
              hours: number('hours', 1, 72),
              preview: '',
              who: { ...whoOf(form), ...who },
            },
            moment(read(form, 'at')),
            // The second subject is written in one language, so translations go with their own titles.
            mark ? '' : read(form, 'second'),
            'issue',
            settingsOf().utm === false ? '' : slugify(read(form, 'utm', 80)),
          );
        const issue = await send(post, own.length ? { except: own.map((one) => one.language!) } : {});
        for (const one of own) await send(one, { language: one.language! }, `:${one.language}`);
        return t('Wysyłka zaplanowana: {title}.', { title: [issue.subject, ...own.map((one) => one.title)].join(', ') });
      },
      count: async (form) => t('Ten list dostanie osób: {count}.', { count: await countAudience(chosen(form), whoOf(form)) }),
      try: async (form) => {
        const to = read(form, 'to').toLowerCase();
        if (!EMAIL.test(to)) throw new Error('Podaj poprawny adres e-mail.');
        const post = await letterOf(form);
        const { html, text, links } = await compose(post);
        const letter = await fill(
          { id: 0, html, text, links, subject: post.title, second: '' },
          (await personByEmail(to)) ?? { id: 0, name: '', track: 0, language: mainLanguage() },
          0,
        );
        await sendLetter({ to, ...letter, subject: `${t('Próba')}: ${letter.subject}` });
        return t('Próba wysłana na {to}.', { to });
      },
      welcome: async (form) => {
        const post = await letterOf(form);
        const event = Object.keys(AUTO).find((one) => one === form.get('event')) ?? 'joined';
        const what = event === 'form.sent' ? read(form, 'form') : event.startsWith('order.') ? read(form, 'product') : '';
        const issue = await planIssue(
          `welcome:${post.id}:${Date.now()}`,
          post,
          {
            lists: chosen(form),
            best: false,
            share: 0,
            hours: 0,
            preview: '',
            days: Math.min(365, Math.max(0, Math.trunc(Number(form.get('days'))) || 0)),
            event,
            what,
            again: event !== 'joined' && form.has('again'),
          },
          now(),
          '',
          event === 'joined' ? 'welcome' : 'auto',
          settingsOf().utm === false ? '' : post.slug,
        );
        await run("UPDATE {nl_issues} SET status = 'sending' WHERE id = ?", issue.id);
        return 'List dodany. Będzie szedł sam od teraz.';
      },
      pause: async (form) => {
        const issue = await findIssue(Number(form.get('id')));
        if (issue) await pause(issue, '');
        return 'Wysyłka wstrzymana.';
      },
      resume: async (form) => {
        await resume(Number(form.get('id')));
        return 'Wysyłka wznowiona.';
      },
      drop: async (form) => {
        const id = Number(form.get('id'));
        await run("UPDATE {nl_sends} SET status = 'left' WHERE issue_id = ? AND status = 'wait'", id);
        await run("UPDATE {nl_issues} SET status = 'done', note = '', ended_at = ? WHERE id = ?", now(), id);
        return 'Reszta nie zostanie wysłana.';
      },
    },
  });
  api.addScreen({
    slug: 'people',
    label: 'Odbiorcy newslettera',
    icon: 'users',
    capability: 'newsletter',
    group: 'reach',
    render: ({ params }) => peopleScreen(params),
    actions: {
      list: async (form) => {
        if (!read(form, 'name')) throw new Error('Podaj nazwę listy.');
        await insert('nl_lists', {
          name: read(form, 'name', 200),
          about: read(form, 'about'),
          open: Number(form.has('open')),
          created_at: now(),
        });
        await noteLists();
        return 'Lista dodana.';
      },
      'list-off': async (form) => {
        await run('DELETE FROM {nl_lists} WHERE id = ?', Number(form.get('id')));
        await noteLists();
        return 'Lista usunięta. Osoby zostają.';
      },
      back: async (form) => {
        await restore(Number(form.get('id')));
        return 'Adres przywrócony. Dostanie następne listy.';
      },
      import: async (form, { user }) => {
        const file = form.get('file');
        if (!(file instanceof File) || !file.size) throw new Error('Wybierz plik CSV.');
        const as = (['active', 'out', 'bounced'] as const).find((one) => one === form.get('as'));
        const text = await file.text();
        const total = peopleRows(text).length;
        if (!total) throw new Error('W pliku nikogo nie ma.');
        const name = `${randomUUID()}.csv`;
        await mkdir(api.dataDir('import'), { recursive: true });
        await writeFile(path.join(api.dataDir('import'), name), text);
        await api.addJob(
          'import',
          t('Import odbiorców newslettera'),
          { file: name, options: { lists: chosen(form), status: as, language: mainLanguage() } },
          user.id,
        );
        return t('Wczytujemy osób: {count}. Możesz zamknąć tę stronę, a wynik zobaczysz u góry tego ekranu.', { count: total });
      },
      add: async (form) => {
        if (!read(form, 'consent')) throw new Error('Napisz, skąd masz zgodę.');
        const { person } = await signUp({
          email: read(form, 'email'),
          name: read(form, 'name'),
          lists: chosen(form),
          language: mainLanguage(),
          source: t('Dodany ręcznie'),
          consent: read(form, 'consent', 500),
        });
        if (person.status === 'out' || person.status === 'complained' || person.left_at)
          throw new Error('Ta osoba się wypisała. Może wrócić tylko sama.');
        await confirm(person.id, 9);
        return 'Osoba dodana.';
      },
      lists: async (form) => {
        await setLists(Number(form.get('id')), chosen(form));
        return 'Zapisane.';
      },
      leave: async (form) => {
        await leave(Number(form.get('id')));
        return 'Osoba wypisana.';
      },
      forget: async (form) => {
        await run('DELETE FROM {nl_people} WHERE id = ?', Number(form.get('id')));
        return 'Dane usunięte.';
      },
    },
  });
}
