import { all, count, insert, now, run } from '@/core/db';
import { mainLanguage, t } from '@/core/i18n';
import { sendLetter } from '@/core/mail';
import type { PluginApi } from '@/core/plugins';
import { findPost, formatDate, type Post } from '@/core/posts';
import { option } from '@/core/options';
import { escapeHtml } from '@/core/util';
import { compose, fill, findIssue, hitsOf, ISSUE_STATUS, issues, pause, planIssue, resume, TYPE, type Issue } from './issues';
import { PROGRAMS } from './letter';
import { reportsUrl } from './reports';
import {
  activeCount,
  confirm,
  consentOf,
  EMAIL,
  findPerson,
  importPeople,
  leave,
  lists,
  listsOf,
  personByEmail,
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
const act = (action: string, id: number, label: string, look = '', more = ''): string =>
  `<form method="post" class="inline"><input type="hidden" name="_action" value="${action}"><input type="hidden" name="id" value="${id}">${more}<button${look}>${label}</button></form>`;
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
  const [sent, left, back] = [sum(['sent', 'spam', 'bounced']), sum(['wait', 'busy']), sum(['failed', 'bounced'])];
  const line = (label: string, value: string): string => `<tr><th scope="row">${label}</th><td>${value}</td></tr>`;
  const errors = await all<{ email: string | null; error: string }>(
    "SELECT p.email, s.error FROM {nl_sends} s LEFT JOIN {nl_people} p ON p.id = s.person_id WHERE s.issue_id = ? AND s.status IN ('failed', 'bounced') ORDER BY s.id DESC LIMIT 30",
    issue.id,
  );
  return `<p><a href="?">${t('Wszystkie wysyłki')}</a></p><h2>${e(issue.subject)}</h2>${issue.note ? `<p class="notice warning">${e(issue.note)}</p>` : ''}<div class="table-wrap"><table class="list"><tbody>${line(t('Stan'), e(ISSUE_STATUS[issue.status]))}${line(t('Początek'), when(issue.starts_at))}${line(t('Wysłane'), String(sent))}${line(t('Czekają'), String(left))}${line(t('Wróciły'), `${back} (${rate(back, sent + back)})`)}${line(t('Zgłoszenia spamu'), String(sum(['spam'])))}${line(
    t('Otwarcia, razem'),
    `${count_((link) => link < 0)} (${rate(
      count_((link) => link < 0),
      sent,
    )})`,
  )}${line(
    t('Kliknięcia, razem'),
    `${count_((link) => link >= 0)} (${rate(
      count_((link) => link >= 0),
      sent,
    )})`,
  )}</tbody></table></div><p class="muted">${t('Sumy obejmują powtórzenia. Część programów otwiera listy sama, więc kliknięcia mówią więcej niż otwarcia.')}</p>
    ${
      issue.second
        ? `<h2>${t('Dwa tematy')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Temat')}</th><th>${t('Wysłane')}</th><th>${t('Otwarcia wiadomości')}</th><th>${t('Kliknięcia')}</th></tr></thead><tbody>${[
            issue.subject,
            issue.second,
          ]
            .map((subject, version) => {
              const mine = sum(['sent', 'spam', 'bounced'], version);
              return `<tr><td>${e(subject)}${issue.picked_at && issue.winner === version ? ` <strong>${t('lepszy')}</strong>` : ''}</td><td class="num">${mine}</td><td class="num">${rate(
                count_((link) => link < 0, version),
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
    <form method="post" class="panel"><input type="hidden" name="post" value="${post.id}"><input type="hidden" name="key" value="${post.id}-${post.version}-${Date.now()}"><h2>${t('Wyślij')}</h2><div><span class="label">${t('Odbiorcy wydania')}</span>${(await ticks()) || `<p>${t('Najpierw utwórz listę na ekranie Odbiorcy.')}</p>`}</div><div class="fields">${field('i_at', t('Kiedy'), 'at', 'type="datetime-local"', '', t('Puste: od razu.'))}${field('i_second', t('Drugi temat do porównania'), 'second', 'maxlength="300"', '', t('Część osób dostanie jeden temat, część drugi, a reszta lepszy z nich.'))}${field('i_share', t('Ile osób na każdy temat (%)'), 'share', 'type="number" min="5" max="50"', '15')}${field('i_hours', t('Ile godzin czekać na wynik'), 'hours', 'type="number" min="1" max="72"', '4')}</div><label class="check"><input type="checkbox" name="best" value="1"> ${t('Do każdego o porze, w której czyta')}</label><div class="form-foot"><button name="_action" value="send" class="primary">${t('Zaplanuj wysyłkę')}</button><input type="email" name="to" value="${e(option('admin_email'))}" aria-label="${t('Adres do próby')}"><button name="_action" value="try" formnovalidate>${t('Wyślij próbę')}</button></div></form>
    <h2>${t('Podgląd')}</h2><p class="muted">${t('Tak list pokażą najczęstsze programy. To przybliżenie, więc wyślij też próbę do siebie.')}</p>${frames.map((one) => `<details class="panel"${one === frames[0] ? ' open' : ''}><summary>${e(one.label)}</summary><iframe sandbox title="${e(one.label)}" srcdoc="${e(one.html)}" style="width:${one.width}px;max-width:100%;height:640px;border:1px solid var(--line);background:#fff"></iframe></details>`).join('')}<details class="panel"><summary>${t('Wersja tekstowa')}</summary><pre style="white-space:pre-wrap">${e(letter.text)}</pre></details>`;
}
async function issuesScreen(params: URLSearchParams): Promise<string> {
  const one = params.get('id') ? await findIssue(Number(params.get('id'))) : null;
  if (one) return issueScreen(one);
  const post = params.get('post') ? await findPost(Number(params.get('post'))) : null;
  if (post) return prepareScreen(post);
  const list = await issues();
  const letters = await all<Post>("SELECT * FROM {posts} WHERE type = ? AND status <> 'trash' ORDER BY updated_at DESC LIMIT 50", TYPE);
  const counts = new Map(
    (
      await all<{ issue_id: number; n: number }>(
        "SELECT issue_id, COUNT(*) AS n FROM {nl_sends} WHERE status IN ('sent', 'spam', 'bounced') GROUP BY issue_id",
      )
    ).map((row) => [Number(row.issue_id), Number(row.n)]),
  );
  const welcome = list.filter((item) => item.kind === 'welcome');
  const table = (rows: Issue[]): string =>
    `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Temat')}</th><th>${t('Stan')}</th><th>${t('Kiedy')}</th><th>${t('Wysłane')}</th></tr></thead><tbody>${rows.map((row) => `<tr><td><a href="?id=${row.id}">${e(row.subject)}</a>${row.note ? `<br><small class="danger">${e(row.note)}</small>` : ''}</td><td>${row.kind === 'welcome' && row.status === 'sending' ? t('Działa') : e(ISSUE_STATUS[row.status])}</td><td>${row.kind === 'welcome' ? t('dni po zapisie: {count}', { count: row.data.days ?? 0 }) : when(row.starts_at)}</td><td class="num">${counts.get(row.id) ?? 0}</td></tr>`).join('')}</tbody></table></div>`;
  return `<p><a class="button primary" href="/admin/content/${TYPE}/new">${t('Napisz list')}</a></p>${letters.length ? `<h2>${t('Listy do wysłania')}</h2><div class="table-wrap"><table class="list"><tbody>${letters.map((letter) => `<tr><td><a href="/admin/content/${TYPE}/${letter.id}">${e(letter.title || t('(bez tytułu)'))}</a></td><td>${when(letter.updated_at)}</td><td><a class="button" href="?post=${letter.id}">${t('Podgląd i wysyłka')}</a></td></tr>`).join('')}</tbody></table></div>` : ''}
    <h2>${t('Wysyłki')}</h2>${list.some((item) => item.kind !== 'welcome') ? table(list.filter((item) => item.kind !== 'welcome')) : `<div class="panel empty">${t('Nic jeszcze nie wysłano.')}</div>`}
    <h2>${t('Powitanie nowych osób')}</h2>${welcome.length ? table(welcome.sort((a, b) => (a.data.days ?? 0) - (b.data.days ?? 0))) : ''}${letters.length ? `<form method="post" class="panel"><div class="fields"><div><label class="label" for="w_post">${t('List')}</label><select id="w_post" name="post">${letters.map((letter) => `<option value="${letter.id}">${e(letter.title)}</option>`).join('')}</select></div>${field('w_days', t('Ile dni po zapisie'), 'days', 'type="number" min="0" max="365" required', '0')}</div><div><span class="label">${t('Odbiorcy wydania')}</span>${await ticks()}</div><div class="form-foot"><button name="_action" value="welcome" class="primary">${t('Dodaj do powitania')}</button></div></form>` : `<p class="muted">${t('Najpierw napisz list.')}</p>`}`;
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
    return `<p><a href="?">${t('Wszyscy odbiorcy')}</a></p><h2>${e(one.email)}</h2><div class="table-wrap"><table class="list"><tbody>${line(t('Stan'), e(STATUS[one.status]))}${line(t('Imię'), e(one.name))}${line(t('Źródło'), e(one.source))}${line(t('Zapis'), when(one.created_at))}${line(t('Potwierdzenie'), when(one.confirmed_at))}${line(t('Treść zgody'), e(consent.text ?? ''))}${line(t('Wypis'), one.left_at ? when(one.left_at) : '')}${line(t('Liczenie po nazwisku'), one.track ? t('zgoda') : t('brak zgody'))}</tbody></table></div><form method="post" class="panel"><input type="hidden" name="id" value="${one.id}"><span class="label">${t('Listy odbiorców')}</span>${await ticks(await listsOf(one.id))}<div class="form-foot"><button name="_action" value="lists" class="primary">${t('Zapisz')}</button></div></form><div class="inline">${one.status === 'active' ? act('leave', one.id, t('Wypisz')) : ''}${act('forget', one.id, t('Usuń wszystkie dane'), ' class="danger"')}</div>${sends.length ? `<h2>${t('Listy do tej osoby')}</h2><div class="table-wrap"><table class="list"><tbody>${sends.map((row) => `<tr><td>${e(row.subject)}</td><td>${when(row.sent_at)}</td><td>${e(row.error)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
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
  return `<nav class="tabs">${(Object.keys(STATUS) as Status[]).map((name) => `<a href="${link({ status: name, page: 0 })}"${status === name ? ' aria-current="page"' : ''}>${e(STATUS[name])}</a>`).join('')}</nav><form method="get" class="inline"><input type="hidden" name="status" value="${status}"><select name="list" aria-label="${t('Lista')}"><option value="">${t('Wszystkie listy')}</option>${groups.map((group) => `<option value="${group.id}"${group.id === list ? ' selected' : ''}>${e(group.name)}</option>`).join('')}</select><input type="search" name="q" value="${e(search)}" placeholder="${t('E-mail lub imię')}" aria-label="${t('Szukaj')}"><button>${t('Pokaż')}</button> <a class="button" href="/pressa/newsletter/export?status=${status}&amp;list=${list}">${t('Pobierz CSV')}</a></form>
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
        const issue = await planIssue(
          `issue:${read(form, 'key', 60)}`,
          await letterOf(form),
          { lists: chosen(form), best: form.has('best'), share: number('share', 5, 50), hours: number('hours', 1, 72), preview: '' },
          moment(read(form, 'at')),
          read(form, 'second'),
        );
        return t('Wysyłka zaplanowana: {title}.', { title: issue.subject });
      },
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
          },
          now(),
          '',
          'welcome',
        );
        await run("UPDATE {nl_issues} SET status = 'sending' WHERE id = ?", issue.id);
        return 'List dodany do powitania. Dostaną go osoby, które zapiszą się od teraz.';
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
        return 'Lista dodana.';
      },
      'list-off': async (form) => {
        await run('DELETE FROM {nl_lists} WHERE id = ?', Number(form.get('id')));
        return 'Lista usunięta. Osoby zostają.';
      },
      import: async (form) => {
        const file = form.get('file');
        if (!(file instanceof File) || !file.size) throw new Error('Wybierz plik CSV.');
        const as = (['active', 'out', 'bounced'] as const).find((one) => one === form.get('as'));
        const result = await importPeople(await file.text(), { lists: chosen(form), status: as, language: mainLanguage() });
        return t('Dodane: {added}. Zmienione: {updated}. Pominięte, bo się wypisały: {skipped}. Błędne adresy: {wrong}.', { ...result });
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
