import { randomUUID } from 'node:crypto';
import { all, count, get, insert, json, now, run } from '@/core/db';
import { mainLanguage, t } from '@/core/i18n';
import { panelScript } from '@/core/panel-scripts';
import type { PluginApi } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { learn, reasonsFor, reasonText } from '@/core/spam';
import { can, findUser, listUsers } from '@/core/users';
import { escapeHtml as e } from '@/core/util';
import {
  addEntry,
  answerTime,
  ARTICLE,
  currentTicket,
  dropTicket,
  entriesOf,
  EXTRA,
  extraOf,
  filesFrom,
  findTicket,
  IMPACT,
  incidentOf,
  markOf,
  mergeTickets,
  noteExtra,
  openTicket,
  PRIORITY,
  servicesOf,
  setClock,
  settingsOf,
  STATE,
  STATUS,
  tagsOf,
  tagText,
  type Impact,
  type Incident,
  type State,
  type Status,
  type Ticket,
} from './model';
import { hasMailbox, htmlOf, readMailbox, tellAnswer, tellGiven, tellOpened } from './mail';
import { filesHtml, keeperOf, topicsOf } from './pages';
import { tellWatchers, watcherCount } from './watch';

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const read = (form: FormData, name: string, most = 200): string =>
  String(form.get(name) ?? '')
    .trim()
    .slice(0, most);
const when = (value: string): string => e(formatDate(value, { dateStyle: 'medium', timeStyle: 'short' }));
const mark = (status: Status): string =>
  `<span class="status ${{ new: 'bad', open: 'pending', waiting: 'off', solved: 'ok', spam: 'off' }[status]}">${e(STATUS[status])}</span>`;
const field = (id: string, label: string, control: string): string =>
  `<div><label class="label" for="${id}">${e(t(label))}</label>${control}</div>`;
const staff = async (): Promise<{ id: number; name: string }[]> =>
  (await listUsers()).filter((user) => can(user, 'support')).map(({ id, name }) => ({ id, name }));
const minutes = (value: number): string =>
  value < 60 ? t('{count} min', { count: value }) : t('{count} godz.', { count: Math.round(value / 60) });
/** Ready answers, with the name of the customer and the number of the request put in. */
export const fillReply = (text: string, ticket: Ticket, author: string): string =>
  text.replace(
    /%(\w+)%/g,
    (whole, name: string) => ({ name: ticket.name, number: String(ticket.id), subject: ticket.subject, author })[name] ?? whole,
  );

async function listScreen(params: URLSearchParams, me: number): Promise<string> {
  const [chosen, tag] = [params.get('status') ?? '', (params.get('tag') ?? '').toLowerCase()];
  const status = Object.hasOwn(STATUS, chosen) ? (chosen as Status) : '';
  const [mine, search, topic] = [params.has('mine'), (params.get('q') ?? '').trim().toLowerCase(), params.get('topic') ?? ''];
  const page = Math.max(1, Number(params.get('page')) || 1);
  const where = [
    status ? 'k.status = ?' : chosen === 'all' ? "k.status <> 'spam'" : "k.status IN ('new', 'open')",
    'x.merged_into IS NULL',
    ...(chosen === 'late' ? ['x.due_at < ?'] : []),
    ...(tag ? ["x.tags LIKE ? ESCAPE '!'"] : []),
    ...(mine ? ['k.assignee_id = ?'] : []),
    ...(topic ? ['k.topic = ?'] : []),
    ...(search
      ? [
          '(LOWER(k.subject) LIKE ? OR LOWER(k.name) LIKE ? OR k.email LIKE ? OR k.id IN (SELECT ticket_id FROM {hd_messages} WHERE LOWER(text) LIKE ?))',
        ]
      : []),
  ].join(' AND ');
  const values = [
    ...(status ? [status] : []),
    ...(chosen === 'late' ? [now()] : []),
    ...(tag ? [`%,${tag.replace(/[!%_]/g, '!$&')},%`] : []),
    ...(mine ? [me] : []),
    ...(topic ? [topic] : []),
    ...(search ? Array.from({ length: 4 }, () => `%${search}%`) : []),
  ];
  const rows = await all<Ticket & { keeper: string | null; tags: string | null; due_at: string | null }>(
    `SELECT k.*, u.name AS keeper, x.tags, x.due_at FROM {hd_tickets} k ${EXTRA} LEFT JOIN {users} u ON u.id = k.assignee_id WHERE ${where} ORDER BY k.urgent DESC, k.updated_at ${status === 'solved' || chosen === 'all' ? 'DESC' : 'ASC'} LIMIT 51 OFFSET ?`,
    ...values,
    (page - 1) * 50,
  );
  const counts = new Map(
    (await all(`SELECT k.status, COUNT(*) AS total FROM {hd_tickets} k ${EXTRA} WHERE x.merged_into IS NULL GROUP BY k.status`)).map(
      (row) => [row.status as string, Number(row.total)],
    ),
  );
  const late = await count(
    `SELECT COUNT(*) FROM {hd_tickets} k ${EXTRA} WHERE k.status IN ('new', 'open') AND x.merged_into IS NULL AND x.due_at < ?`,
    now(),
  );
  const why = status === 'spam' ? await reasonsFor(rows.map((row) => `ticket:${row.id}`)) : new Map<string, string[]>();
  const tags = await knownTags();
  const tab = (value: string, label: string, total?: number): string =>
    `<a href="?${value ? `status=${value}` : ''}"${chosen === value ? ' aria-current="page"' : ''}>${e(label)}${total ? ` (${total})` : ''}</a>`;
  const link = (to: number): string =>
    `?${new URLSearchParams(Object.entries({ status: chosen, q: search, topic, tag, ...(mine ? { mine: '1' } : {}), page: String(to) }).filter(([, value]) => value))}`;
  const time = await answerTime();
  const people = await staff();
  return `<nav class="tabs">${tab('', t('Do zrobienia'), (counts.get('new') ?? 0) + (counts.get('open') ?? 0))}${late || chosen === 'late' ? tab('late', t('Po terminie'), late) : ''}${tab('waiting', STATUS.waiting, counts.get('waiting'))}${tab('solved', STATUS.solved)}${tab('all', t('Wszystkie'))}${tab('spam', STATUS.spam, counts.get('spam'))}</nav>
    <form method="get" class="inline">${chosen ? `<input type="hidden" name="status" value="${e(chosen)}">` : ''}<input type="search" name="q" value="${e(search)}" aria-label="${t('Szukaj')}" placeholder="${t('Szukaj w zgłoszeniach')}">${tags.length ? `<select name="tag" aria-label="${t('Etykieta')}"><option value="">${t('Wszystkie etykiety')}</option>${tags.map((one) => `<option${one === tag ? ' selected' : ''}>${e(one)}</option>`).join('')}</select>` : ''}<label class="check"><input type="checkbox" name="mine" value="1"${mine ? ' checked' : ''}> ${t('Tylko moje')}</label><button>${t('Szukaj')}</button></form>${time === null ? '' : `<p class="muted">${e(t('Pierwsza odpowiedź przychodzi zwykle po: {time} (ostatnie 30 dni).', { time: minutes(time) }))}</p>`}
    ${
      rows.length
        ? `<form method="post"><div class="table-wrap"><table class="list"><thead><tr><th class="check"><input type="checkbox" data-check-all aria-label="${t('Zaznacz wszystkie')}"></th><th>${t('Temat')}</th><th>${t('Kto')}</th><th>${t('Stan')}</th><th>${t('Prowadzi')}</th><th>${t('Zmiana')}</th></tr></thead><tbody>${rows
            .slice(0, 50)
            .map(
              (row) =>
                `<tr><td class="check"><input type="checkbox" name="ids" value="${row.id}" aria-label="${e(t('Zaznacz: {title}', { title: row.subject }))}"></td><td><a href="?id=${row.id}">#${row.id} ${e(row.subject)}</a>${priorityMark(row.urgent)}${row.topic || tagsOf(row.tags).length ? `<br><small class="muted">${e([row.topic, ...tagsOf(row.tags).map((one) => `#${one}`)].filter(Boolean).join(' '))}</small>` : ''}${why.get(`ticket:${row.id}`)?.length ? `<br><small>${e(t('Powód: {reasons}.', { reasons: reasonText(why.get(`ticket:${row.id}`)!) }))}</small>` : ''}</td><td>${e(row.name)}<br><small class="muted">${e(row.email)}</small></td><td>${mark(row.status)}${['new', 'open'].includes(row.status) ? dueText(row.due_at) : ''}</td><td>${e(row.keeper ?? '')}</td><td class="num">${when(row.updated_at)}</td></tr>`,
            )
            .join(
              '',
            )}</tbody></table></div><div class="form-foot"><select name="to" aria-label="${t('Co zrobić z zaznaczonymi')}"><option value="solved">${t('Załatwione')}</option>${people.map((one) => `<option value="u${one.id}">${e(t('Prowadzi: {name}', { name: one.name }))}</option>`).join('')}${Object.entries(
            PRIORITY,
          )
            .map(([value, label]) => `<option value="p${value}">${e(t('Priorytet: {name}', { name: label.toLowerCase() }))}</option>`)
            .join(
              '',
            )}<option value="merge">${t('Połącz w jedno')}</option><option value="spam">${t('To spam')}</option>${chosen === 'spam' ? `<option value="open">${t('To nie spam')}</option><option value="drop">${t('Usuń na zawsze')}</option>` : ''}</select><button name="_action" value="many">${t('Zastosuj')}</button></div></form>`
        : `<div class="panel empty">${chosen ? t('Nie ma tu zgłoszeń.') : t('Wszystko załatwione.')}</div>`
    }
    ${page > 1 || rows.length > 50 ? `<nav class="pager">${page > 1 ? `<a class="button" href="${e(link(page - 1))}">${t('Wstecz')}</a>` : ''}${rows.length > 50 ? `<a class="button" href="${e(link(page + 1))}">${t('Dalej')}</a>` : ''}</nav>` : ''}
    <div class="form-foot"><a class="button" href="?new">${t('Zapisz zgłoszenie za kogoś')}</a>${hasMailbox() ? `<form method="post"><button name="_action" value="mailbox" data-busy>${t('Sprawdź skrzynkę teraz')}</button></form>` : ''}</div>`;
}
const knownTags = async (): Promise<string[]> =>
  [...new Set((await all("SELECT DISTINCT tags FROM {x_support_extra} WHERE tags <> ''")).flatMap((row) => tagsOf(row.tags)))].sort(
    (a, b) => a.localeCompare(b),
  );
const priorityMark = (urgent: number): string =>
  Number(urgent)
    ? ` <span class="status ${Number(urgent) > 0 ? 'bad' : 'off'}">${e(PRIORITY[String(urgent)] ?? PRIORITY['1'])}</span>`
    : '';
const dueText = (due: string | null): string =>
  due
    ? `<br><small class="${due < now() ? 'danger' : 'muted'}">${e(t(due < now() ? 'Termin minął: {time}' : 'Odpowiedz do: {time}', { time: formatDate(due, { dateStyle: 'medium', timeStyle: 'short' }) }))}</small>`
    : '';
/** Asks every ten seconds who else writes here and whether anything has come, and tells others that somebody writes. */
const TOGETHER =
  "{ const text = document.getElementById('r_text'), box = document.getElementById('r_others'); const ask = async () => { const form = new FormData(); form.set('ticket', box.dataset.ticket); form.set('last', box.dataset.last); if (text.value.trim()) form.set('writes', '1'); const answer = await fetch((document.documentElement.dataset.base ?? '') + '/pressa/support/typing', { method: 'POST', body: form }).catch(() => null); if (!answer?.ok) return; const said = await answer.json(); box.textContent = said.text; box.hidden = !said.text; }; void ask(); setInterval(() => { if (document.visibilityState === 'visible') void ask(); }, 10000); }";
/** Puts a prepared answer under what is already written. */
const READY =
  "document.getElementById('r_ready').addEventListener('change', ({ target }) => { if (!target.value) return; const text = document.getElementById('r_text'); text.value = (text.value ? text.value + '\\n\\n' : '') + target.value; target.value = ''; text.focus(); });";
async function oneScreen(ticket: Ticket, name: string): Promise<string> {
  const [entries, people] = [await entriesOf(ticket.id, true), await staff()];
  const earlier = await all<Ticket>(
    `SELECT k.* FROM {hd_tickets} k ${EXTRA} WHERE k.email = ? AND k.id <> ? AND k.status <> 'spam' AND x.merged_into IS NULL ORDER BY k.id DESC LIMIT 10`,
    ticket.email,
    ticket.id,
  );
  const [extra, tags] = [await extraOf(ticket.id), await knownTags()];
  const why = ticket.status === 'spam' ? (await reasonsFor([`ticket:${ticket.id}`])).get(`ticket:${ticket.id}`) : undefined;
  const ready = (Array.isArray(settingsOf().replies) ? settingsOf().replies : []).filter((row: any) => row?.title && row?.text);
  const own = markOf(ticket.id);
  return `<p><a href="?">${t('Wszystkie zgłoszenia')}</a></p><div class="hd-admin"><div><h2>${e(ticket.subject)}</h2><p>${mark(ticket.status)}${priorityMark(ticket.urgent)} <span class="muted">#${ticket.id}${ticket.topic ? `, ${e(ticket.topic)}` : ''}</span>${['new', 'open'].includes(ticket.status) ? dueText(extra.due_at) : ''}</p>${why?.length ? `<p class="notice warning">${e(t('Powód: {reasons}.', { reasons: reasonText(why) }))}</p>` : ''}
    <ol class="hd-entries">${entries.map((entry) => `<li class="panel is-${entry.kind}"><p><b>${e(entry.author)}</b> <small class="muted">${when(entry.created_at)}${entry.kind === 'note' ? `, ${t('notatka, klient jej nie widzi')}` : ''}</small></p><div>${htmlOf(entry.text)}</div>${filesHtml(entry.files, entry.id, own)}</li>`).join('')}</ol>
    <p class="notice" id="r_others" role="status" data-ticket="${ticket.id}" data-last="${Math.max(0, ...entries.map((entry) => Number(entry.id)))}" hidden></p><form method="post" enctype="multipart/form-data" class="panel" data-guard><input type="hidden" name="id" value="${ticket.id}">${ready.length ? `<p><label class="label" for="r_ready">${t('Gotowa odpowiedź')}</label><select id="r_ready"><option value="">${t('Wybierz')}</option>${ready.map((row: any) => `<option value="${e(fillReply(String(row.text), ticket, name))}">${e(row.title)}</option>`).join('')}</select></p>${panelScript(READY)}` : ''}<label class="label" for="r_text">${t('Wiadomość')}</label><textarea id="r_text" name="text" rows="7" required></textarea><p><label class="label" for="r_files">${t('Załączniki')}</label><input id="r_files" type="file" name="files" multiple></p><div class="form-foot"><button class="primary" name="_action" value="reply">${t('Odpowiedz')}</button><button name="_action" value="finish">${t('Odpowiedz i zamknij')}</button><button name="_action" value="note">${t('Dodaj notatkę dla zespołu')}</button></div></form>${panelScript(TOGETHER)}</div>
    <aside><form method="post" class="panel"><input type="hidden" name="id" value="${ticket.id}">${field('t_status', 'Stan', `<select id="t_status" name="status">${(Object.entries(STATUS) as [Status, string][]).map(([value, label]) => `<option value="${value}"${value === ticket.status ? ' selected' : ''}>${e(label)}</option>`).join('')}</select>`)}${field('t_keeper', 'Prowadzi', `<select id="t_keeper" name="keeper"><option value="">${t('Nikt')}</option>${people.map((one) => `<option value="${one.id}"${one.id === ticket.assignee_id ? ' selected' : ''}>${e(one.name)}</option>`).join('')}</select>`)}${topicsOf().length ? field('t_topic', 'Czego dotyczy', `<select id="t_topic" name="topic"><option value=""></option>${[...new Set([...topicsOf(), ...(ticket.topic ? [ticket.topic] : [])])].map((topic) => `<option${topic === ticket.topic ? ' selected' : ''}>${e(topic)}</option>`).join('')}</select>`) : ''}${field(
      't_urgent',
      'Priorytet',
      `<select id="t_urgent" name="urgent">${['2', '1', '0', '-1']
        .map(
          (value) => `<option value="${value}"${Number(ticket.urgent) === Number(value) ? ' selected' : ''}>${e(PRIORITY[value])}</option>`,
        )
        .join('')}</select>`,
    )}${field(
      't_tags',
      'Etykiety',
      `<input id="t_tags" name="tags" list="t_known" maxlength="400" value="${e(extra.tags.join(', '))}" placeholder="${t('faktura, zwrot')}"><datalist id="t_known">${tags.map((tag) => `<option value="${e(tag)}">`).join('')}</datalist>`,
    )}<div class="form-foot"><button name="_action" value="save">${t('Zapisz')}</button></div></form>
    <section class="panel"><h2>${e(ticket.name)}</h2><p><a href="mailto:${e(ticket.email)}">${e(ticket.email)}</a></p>${ticket.rating === null ? '' : `<p>${t('Ocena')}: <strong>${ticket.rating ? t('Dobrze') : t('Słabo')}</strong>${extra.opinion ? `<br>${htmlOf(extra.opinion)}` : ''}</p>`}${earlier.length && ticket.status !== 'spam' ? `<form method="post"><input type="hidden" name="id" value="${ticket.id}">${field('t_into', 'Połącz z innym zgłoszeniem', `<select id="t_into" name="into">${earlier.map((one) => `<option value="${one.id}">#${one.id} ${e(one.subject)}</option>`).join('')}</select>`)}<div class="form-foot"><button name="_action" value="merge" data-confirm-text="${e(t('Przenieść całą rozmowę do wybranego zgłoszenia? Tego nie da się cofnąć.'))}">${t('Połącz')}</button></div></form>` : ''}${earlier.length ? `<h3>${t('Inne zgłoszenia')}</h3><ul class="plain-list">${earlier.map((one) => `<li><a href="?id=${one.id}">#${one.id} ${e(one.subject)}</a>${mark(one.status)}</li>`).join('')}</ul>` : ''}</section></aside></div>
    <style>.hd-admin{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:20px}.hd-admin h2{margin:0 0 10px}.hd-admin>div>p{margin:0 0 16px}.hd-admin .panel+.panel,.hd-entries+form,.hd-entries .panel{margin-top:14px}.hd-admin aside .label{margin-top:14px}.hd-admin aside :is(select,input:not([type=checkbox])){width:100%}.hd-admin aside form>div:first-of-type .label{margin-top:0}.hd-admin textarea{width:100%}.hd-entries{margin:0;padding:0;list-style:none}.hd-entries li>div{overflow-wrap:anywhere}.hd-entries .is-note{border-style:dashed}.hd-entries .is-staff{border-inline-start:3px solid var(--accent)}@media(max-width:900px){.hd-admin{grid-template-columns:minmax(0,1fr)}}</style>`;
}
const newScreen = (): string =>
  `<p><a href="?">${t('Wszystkie zgłoszenia')}</a></p><form method="post" class="panel"><h2>${t('Zapisz zgłoszenie za kogoś')}</h2><p class="muted">${t('Na przykład po rozmowie telefonicznej. Klient dostanie wiadomość z linkiem.')}</p><div class="fields rows">${field('n_name', 'Imię i nazwisko', '<input id="n_name" name="name" required>')}${field('n_email', 'E-mail', '<input id="n_email" name="email" type="email" required>')}${field('n_subject', 'Temat', '<input id="n_subject" name="subject" required maxlength="190">')}${field('n_text', 'Opis', '<textarea id="n_text" name="text" rows="6" required></textarea>')}</div><input type="hidden" name="key" value="${randomUUID()}"><div class="form-foot"><button class="primary" name="_action" value="add">${t('Zapisz')}</button></div></form>`;

async function opinionsScreen(): Promise<string> {
  const rows = await all(
    'SELECT p.id, p.title, p.type, SUM(v.good) AS good, COUNT(*) AS total, MAX(v.created_at) AS last FROM {hd_votes} v JOIN {posts} p ON p.id = v.post_id GROUP BY p.id, p.title, p.type ORDER BY SUM(v.good) * 1.0 / COUNT(*), COUNT(*) DESC LIMIT 300',
  );
  const comments = await all(
    "SELECT v.comment, v.good, v.created_at, p.id, p.title FROM {hd_votes} v JOIN {posts} p ON p.id = v.post_id WHERE v.comment <> '' ORDER BY v.id DESC LIMIT 50",
  );
  const missed = await all('SELECT query, hits FROM {searches} WHERE found = 0 ORDER BY hits DESC LIMIT 20').catch(() => []);
  return `${
    rows.length
      ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Artykuł')}</th><th>${t('Pomógł')}</th><th>${t('Głosy')}</th></tr></thead><tbody>${rows
          .map((row) => {
            const share = Math.round((Number(row.good) / Number(row.total)) * 100);
            return `<tr><td><a href="/admin/content/${e(row.type)}/${row.id}">${e(row.title)}</a></td><td class="num"><span class="status ${share >= 70 ? 'ok' : share >= 40 ? 'pending' : 'bad'}">${share}%</span></td><td class="num">${row.total}</td></tr>`;
          })
          .join('')}</tbody></table></div>`
      : `<div class="panel empty">${t('Nikt jeszcze nie ocenił artykułów.')}</div>`
  }
    ${comments.length ? `<section class="panel"><h2>${t('Komentarze')}</h2><ul class="plain-list">${comments.map((row) => `<li><span>${e(row.comment)}<br><small><a href="/admin/content/${ARTICLE}/${row.id}">${e(row.title)}</a>, ${when(row.created_at)}</small></span></li>`).join('')}</ul></section>` : ''}
    ${missed.length ? `<section class="panel"><h2>${t('Czego ludzie szukali i nie znaleźli')}</h2><p class="muted">${t('Dobre tematy na nowe artykuły.')}</p><ul class="plain-list">${missed.map((row) => `<li><span>${e(row.query)}</span><b>${row.hits}</b></li>`).join('')}</ul></section>` : ''}`;
}
/** What customers think of the help they got, for each person and topic, over the last ninety days. */
async function ratingsHtml(): Promise<string> {
  const rows = await all<{ id: number; subject: string; rating: number; topic: string; keeper: string | null; opinion: string | null }>(
    `SELECT k.id, k.subject, k.rating, k.topic, u.name AS keeper, x.opinion FROM {hd_tickets} k ${EXTRA} LEFT JOIN {users} u ON u.id = k.assignee_id WHERE k.rating IS NOT NULL AND k.updated_at > ? ORDER BY k.updated_at DESC LIMIT 5000`,
    new Date(Date.now() - 90 * 864e5).toISOString(),
  );
  if (!rows.length) return '';
  const table = (title: string, of: (row: (typeof rows)[number]) => string): string => {
    const groups = new Map<string, number[]>();
    for (const row of rows) groups.set(of(row), [...(groups.get(of(row)) ?? []), Number(row.rating)]);
    return `<table class="list"><thead><tr><th>${title}</th><th>${t('Dobrze')}</th><th>${t('Oceny')}</th></tr></thead><tbody>${[...groups]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([name, given]) => {
        const share = Math.round((given.filter(Boolean).length / given.length) * 100);
        return `<tr><td>${e(name || t('Nikt'))}</td><td class="num"><span class="status ${share >= 80 ? 'ok' : share >= 60 ? 'pending' : 'bad'}">${share}%</span></td><td class="num">${given.length}</td></tr>`;
      })
      .join('')}</tbody></table>`;
  };
  const said = rows.filter((row) => row.opinion).slice(0, 30);
  return `<h2>${t('Zgłoszenia, ostatnie 90 dni')}</h2><div class="table-wrap">${table(t('Prowadzi'), (row) => row.keeper ?? '')}</div>${rows.some((row) => row.topic) ? `<div class="table-wrap">${table(t('Temat'), (row) => row.topic || t('Bez tematu'))}</div>` : ''}${said.length ? `<section class="panel"><h2>${t('Komentarze')}</h2><ul class="plain-list">${said.map((row) => `<li><span>${e(row.opinion!)}<br><small><a href="/admin/x/support/tickets?id=${row.id}">#${row.id} ${e(row.subject)}</a></small></span><span class="status ${Number(row.rating) ? 'ok' : 'bad'}">${Number(row.rating) ? t('Dobrze') : t('Słabo')}</span></li>`).join('')}</ul></section>` : ''}<h2>${t('Artykuły')}</h2>`;
}
async function statusScreen(params: URLSearchParams): Promise<string> {
  const watchers = settingsOf().watch ? await watcherCount() : 0;
  const rows = (
    await all('SELECT * FROM {hd_incidents} ORDER BY CASE WHEN ended_at IS NULL THEN 0 ELSE 1 END, started_at DESC LIMIT 100')
  ).map(incidentOf);
  const services = servicesOf();
  const options = (values: Record<string, string>, chosen: string): string =>
    Object.entries(values)
      .map(([value, label]) => `<option value="${value}"${value === chosen ? ' selected' : ''}>${e(label)}</option>`)
      .join('');
  const one = rows.find((row) => row.id === Number(params.get('id')));
  const form = `<form method="post" class="panel"><h2>${one ? e(one.title) : t('Zgłoś problem albo zaplanowane prace')}</h2>${one ? `<input type="hidden" name="id" value="${one.id}">` : ''}<div class="fields rows">${one ? '' : field('i_title', 'Tytuł', '<input id="i_title" name="title" required maxlength="190">')}${field('i_state', 'Stan', `<select id="i_state" name="state">${options(STATE, one?.state ?? 'looking')}</select>`)}${field('i_impact', 'Co się dzieje', `<select id="i_impact" name="impact">${options(IMPACT, one?.impact ?? 'part')}</select>`)}${one ? '' : field('i_start', 'Początek', '<input id="i_start" name="start" type="datetime-local">')}${field('i_text', 'Co napisać klientom', '<textarea id="i_text" name="text" rows="4" required maxlength="5000"></textarea>')}</div>${services.length ? `<p class="label">${t('Których usług dotyczy')}</p><p role="group" aria-label="${t('Których usług dotyczy')}">${services.map((service) => `<label class="check"><input type="checkbox" name="services" value="${e(service.name)}"${one?.services.includes(service.name) ? ' checked' : ''}> ${e(service.name)}</label>`).join(' ')}</p>` : `<p class="muted">${t('Listę usług ułożysz w ustawieniach wtyczki.')}</p>`}${watchers ? `<p><label class="check"><input type="checkbox" name="tell" value="1" checked> ${e(t('Napisz do osób, które o to prosiły ({count})', { count: watchers }))}</label></p>` : ''}<div class="form-foot"><button class="primary" name="_action" value="save">${one ? t('Dodaj aktualizację') : t('Opublikuj')}</button></div></form>`;
  return `${
    one
      ? `<p><a href="?">${t('Wszystkie zdarzenia')}</a></p>${form}<ul class="plain-list panel">${[...one.updates]
          .reverse()
          .map((update) => `<li><span><small>${when(update.at)}, ${e(STATE[update.state])}</small><br>${htmlOf(update.text)}</span></li>`)
          .join('')}</ul>`
      : ''
  }${one ? '' : rows.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Zdarzenie')}</th><th>${t('Stan')}</th><th>${t('Początek')}</th><th></th></tr></thead><tbody>${rows.map((row) => `<tr><td><a href="?id=${row.id}">${e(row.title)}</a><br><small class="muted">${e(IMPACT[row.impact])}${row.services.length ? `: ${e(row.services.join(', '))}` : ''}</small></td><td><span class="status ${row.ended_at ? 'ok' : 'bad'}">${e(STATE[row.state])}</span></td><td class="num">${when(row.started_at)}</td><td><form method="post"><input type="hidden" name="id" value="${row.id}"><button class="plain danger" name="_action" value="drop" data-confirm-text="${e(t('Usunąć to zdarzenie?'))}">${t('Usuń')}</button></form></td></tr>`).join('')}</tbody></table></div>` : `<div class="panel empty">${t('Nie było jeszcze żadnych zdarzeń.')}</div>`}${one ? '' : form}`;
}

export function addScreens(api: PluginApi): void {
  const ticketOf = async (form: FormData): Promise<Ticket> => {
    const ticket = await findTicket(Number(form.get('id')));
    if (!ticket) throw new Error('Nie ma takiego zgłoszenia.');
    return ticket;
  };

  const reply = async (form: FormData, user: { id: number; name: string }, next?: Status): Promise<string> => {
    const [ticket, text] = [await ticketOf(form), read(form, 'text', 60_000)];
    if (!text) throw new Error('Napisz wiadomość.');
    const files = await filesFrom(form, true);
    await addEntry(ticket, { kind: 'staff', author: user.name, userId: user.id, text, files }, next);
    await tellAnswer(ticket, text, user.name, files, next === 'solved');
    await run('DELETE FROM {x_support_typing} WHERE ticket = ? AND user_id = ?', ticket.id, user.id);
    return 'Odpowiedź wysłana.';
  };
  const spam = async (ticket: Ticket, is: boolean): Promise<void> => {
    const [first] = await entriesOf(ticket.id, true);
    await learn(`ticket:${ticket.id}`, { author: ticket.name, email: ticket.email, text: `${ticket.subject}\n${first?.text ?? ''}` }, is);
  };
  const move = async (ticket: Ticket, status: Status): Promise<void> => {
    if (status === ticket.status) return;
    if (status === 'spam' || ticket.status === 'spam') await spam(ticket, status === 'spam');
    await run('UPDATE {hd_tickets} SET status = ?, updated_at = ? WHERE id = ?', status, now(), ticket.id);
    if (!['new', 'open'].includes(status)) await setClock(ticket, null);
    else if (!['new', 'open'].includes(ticket.status)) await setClock(ticket, now());
    // Nobody has heard about a request that was held from the start.
    if (ticket.status === 'spam' && status !== 'solved' && (await extraOf(ticket.id)).untold) {
      await noteExtra(ticket.id, { untold: 0 });
      await tellOpened((await findTicket(ticket.id))!);
    }
  };
  const setPriority = async (ticket: Ticket, urgent: number): Promise<void> => {
    if (urgent === Number(ticket.urgent)) return;
    await run('UPDATE {hd_tickets} SET urgent = ? WHERE id = ?', urgent, ticket.id);
    const { waiting_at } = await extraOf(ticket.id);
    if (waiting_at) await setClock({ id: ticket.id, urgent }, waiting_at);
  };
  api.addScreen({
    slug: 'tickets',
    label: 'Zgłoszenia klientów',
    icon: 'inbox',
    capability: 'support',
    group: 'content',
    render: async ({ params, user }) => {
      const ticket = params.get('id') ? await currentTicket(await findTicket(Number(params.get('id')))) : null;
      return ticket ? oneScreen(ticket, user.name) : params.has('new') ? newScreen() : listScreen(params, user.id);
    },
    actions: {
      reply: (form, { user }) => reply(form, user),
      finish: (form, { user }) => reply(form, user, 'solved'),
      note: async (form, { user }) => {
        const [ticket, text] = [await ticketOf(form), read(form, 'text', 60_000)];
        if (!text) throw new Error('Napisz wiadomość.');
        await addEntry(ticket, { kind: 'note', author: user.name, userId: user.id, text, files: await filesFrom(form, true) });
        return 'Notatka dodana.';
      },
      save: async (form, { user }) => {
        const ticket = await ticketOf(form);
        const topic = form.has('topic') ? read(form, 'topic', 190) : ticket.topic;
        const keeper = Number(form.get('keeper')) || (topic !== ticket.topic && !ticket.assignee_id ? await keeperOf(topic) : null) || null;
        if (keeper && !can((await findUser(keeper)) ?? null, 'support')) throw new Error('Ta osoba nie ma dostępu do zgłoszeń.');
        const status = read(form, 'status', 10);
        if (Object.hasOwn(STATUS, status)) await move(ticket, status as Status);
        await run('UPDATE {hd_tickets} SET assignee_id = ?, topic = ? WHERE id = ?', keeper, topic, ticket.id);
        const urgent = read(form, 'urgent', 3);
        if (form.has('urgent') && Object.hasOwn(PRIORITY, urgent)) await setPriority(ticket, Number(urgent));
        if (form.has('tags')) await noteExtra(ticket.id, { tags: tagText(read(form, 'tags', 400)) });
        if (keeper && keeper !== ticket.assignee_id && keeper !== user.id) await tellGiven(keeper, [ticket]);
        return 'Zapisane.';
      },
      merge: async (form) => {
        const [ticket, into] = [await ticketOf(form), await findTicket(Number(form.get('into')))];
        if (!into) throw new Error('Nie ma takiego zgłoszenia.');
        await mergeTickets(ticket, into);
        return t('Zgłoszenia połączone. Cała rozmowa jest w #{number}.', { number: into.id });
      },
      many: async (form, { user }) => {
        const [ids, to] = [form.getAll('ids').map(Number).filter(Boolean), read(form, 'to', 20)];
        if (!ids.length) throw new Error('Zaznacz co najmniej jedną pozycję.');
        const keeper = /^u(\d+)$/.exec(to)?.[1];
        if (keeper && !can((await findUser(Number(keeper))) ?? null, 'support')) throw new Error('Ta osoba nie ma dostępu do zgłoszeń.');
        if (to === 'merge') {
          const [first, ...rest] = (await Promise.all([...ids].sort((a, b) => a - b).map(findTicket))).filter(
            (one): one is Ticket => !!one,
          );
          if (!rest.length) throw new Error('Zaznacz co najmniej dwa zgłoszenia.');
          // Checked before anything moves, so a wrong choice joins nothing.
          if (rest.some((one) => one.email.toLowerCase() !== first.email.toLowerCase()))
            throw new Error('Można połączyć tylko zgłoszenia tej samej osoby, bo widzi ona całą rozmowę.');
          for (const one of rest) await mergeTickets(one, (await findTicket(first.id))!);
          return t('Zgłoszenia połączone. Cała rozmowa jest w #{number}.', { number: first.id });
        }
        const [given, priority] = [[] as Ticket[], /^p(-?\d)$/.exec(to)?.[1]];
        for (const id of ids) {
          const ticket = await findTicket(id);
          if (!ticket) continue;
          if (to === 'drop') {
            if (ticket.status === 'spam') await dropTicket(id);
          } else if (keeper) {
            await run('UPDATE {hd_tickets} SET assignee_id = ? WHERE id = ?', Number(keeper), id);
            if (ticket.assignee_id !== Number(keeper)) given.push(ticket);
          } else if (priority && Object.hasOwn(PRIORITY, priority)) await setPriority(ticket, Number(priority));
          else if (['solved', 'spam', 'open'].includes(to)) await move(ticket, to as Status);
        }
        if (Number(keeper) !== user.id) await tellGiven(Number(keeper), given);
        return t('Zmienione: {count}.', { count: ids.length });
      },
      add: async (form, { user }) => {
        const [name, email, subject, text] = [
          read(form, 'name'),
          read(form, 'email').toLowerCase(),
          read(form, 'subject'),
          read(form, 'text', 60_000),
        ];
        if (!name || !EMAIL.test(email) || !subject || !text) throw new Error('Uzupełnij wszystkie pola i poprawny e-mail.');
        const { ticket, fresh } = await openTicket({
          key: `panel:${read(form, 'key', 40)}`,
          subject,
          name,
          email,
          language: mainLanguage(),
          origin: 'panel',
          text,
          by: user,
        });
        if (fresh) await tellOpened(ticket);
        return t('Zgłoszenie {number} zapisane.', { number: ticket.id });
      },
      mailbox: async () => {
        const done = await readMailbox();
        return t('Nowe zgłoszenia: {opened}, odpowiedzi: {added}, spam: {spam}.', {
          opened: done.opened,
          added: done.added + done.note,
          spam: done.spam,
        });
      },
    },
  });
  api.addScreen({
    slug: 'opinions',
    label: 'Oceny',
    icon: 'star',
    capability: 'support',
    group: 'content',
    render: async () => `${await ratingsHtml()}${await opinionsScreen()}`,
  });
  api.addScreen({
    slug: 'status',
    label: 'Stan usług',
    icon: 'gauge',
    capability: 'support',
    group: 'content',
    render: ({ params }) => statusScreen(params),
    actions: {
      save: async (form) => {
        const [state, impact, text] = [read(form, 'state', 12) as State, read(form, 'impact', 12) as Impact, read(form, 'text', 5000)];
        if (!Object.hasOwn(STATE, state) || !Object.hasOwn(IMPACT, impact) || !text) throw new Error('Napisz, co się dzieje.');
        const services = JSON.stringify(
          form
            .getAll('services')
            .map(String)
            .filter((name) => servicesOf().some((service) => service.name === name)),
        );
        const update = { at: now(), state, text };
        const id = Number(form.get('id'));
        if (id) {
          const one: Incident | null = await get('SELECT * FROM {hd_incidents} WHERE id = ?', id).then((row) =>
            row ? incidentOf(row) : null,
          );
          if (!one) throw new Error('Nie ma takiego zdarzenia.');
          await run(
            'UPDATE {hd_incidents} SET state = ?, impact = ?, services = ?, updates = ?, ended_at = ? WHERE id = ?',
            state,
            impact,
            services,
            JSON.stringify([...one.updates, update]),
            state === 'solved' ? (one.ended_at ?? now()) : null,
            id,
          );
          if (form.has('tell') && settingsOf().watch)
            await tellWatchers(api, { ...one, state, impact, services: json(services, []) }, text);
          return 'Aktualizacja dodana.';
        }
        const title = read(form, 'title', 190);
        if (!title) throw new Error('Podaj tytuł.');
        const start = read(form, 'start', 16);
        const { iso, moment } = await import('../booking/time');
        const { option } = await import('@/core/options');
        const made = await insert('hd_incidents', {
          title,
          state,
          impact,
          services,
          updates: JSON.stringify([update]),
          started_at: /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start) ? iso(moment(start, option('timezone'))) : now(),
          ended_at: state === 'solved' ? now() : null,
        });
        if (form.has('tell') && settingsOf().watch)
          await tellWatchers(api, { id: made, title, state, impact, services: json(services, []) }, text);
        return 'Zdarzenie opublikowane.';
      },
      drop: async (form) => {
        await run('DELETE FROM {hd_incidents} WHERE id = ?', Number(form.get('id')));
        return 'Zdarzenie usunięte.';
      },
    },
  });
}
