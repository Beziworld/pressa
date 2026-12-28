import { randomUUID } from 'node:crypto';
import { all, get, insert, now, run } from '@/core/db';
import { mainLanguage, t } from '@/core/i18n';
import { panelScript } from '@/core/panel-scripts';
import type { PluginApi } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { learn } from '@/core/spam';
import { can, findUser, listUsers } from '@/core/users';
import { escapeHtml as e } from '@/core/util';
import {
  addEntry,
  answerTime,
  ARTICLE,
  dropTicket,
  entriesOf,
  findTicket,
  IMPACT,
  incidentOf,
  keepFile,
  markOf,
  openTicket,
  servicesOf,
  settingsOf,
  STATE,
  STATUS,
  type Impact,
  type Incident,
  type Kept,
  type State,
  type Status,
  type Ticket,
} from './model';
import { hasMailbox, htmlOf, readMailbox, tellAnswer, tellOpened, tellStaff } from './mail';
import { filesHtml, topicsOf } from './pages';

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
  const chosen = params.get('status') ?? '';
  const status = Object.hasOwn(STATUS, chosen) ? (chosen as Status) : '';
  const [mine, search, topic] = [params.has('mine'), (params.get('q') ?? '').trim().toLowerCase(), params.get('topic') ?? ''];
  const page = Math.max(1, Number(params.get('page')) || 1);
  const where = [
    status ? 'k.status = ?' : chosen === 'all' ? "k.status <> 'spam'" : "k.status IN ('new', 'open')",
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
    ...(mine ? [me] : []),
    ...(topic ? [topic] : []),
    ...(search ? Array.from({ length: 4 }, () => `%${search}%`) : []),
  ];
  const rows = await all<Ticket & { keeper: string | null }>(
    `SELECT k.*, u.name AS keeper FROM {hd_tickets} k LEFT JOIN {users} u ON u.id = k.assignee_id WHERE ${where} ORDER BY k.urgent DESC, k.updated_at ${status === 'solved' || chosen === 'all' ? 'DESC' : 'ASC'} LIMIT 51 OFFSET ?`,
    ...values,
    (page - 1) * 50,
  );
  const counts = new Map(
    (await all('SELECT status, COUNT(*) AS total FROM {hd_tickets} GROUP BY status')).map((row) => [
      row.status as string,
      Number(row.total),
    ]),
  );
  const tab = (value: string, label: string, total?: number): string =>
    `<a href="?${value ? `status=${value}` : ''}"${chosen === value ? ' aria-current="page"' : ''}>${e(label)}${total ? ` (${total})` : ''}</a>`;
  const link = (to: number): string =>
    `?${new URLSearchParams(Object.entries({ status: chosen, q: search, topic, ...(mine ? { mine: '1' } : {}), page: String(to) }).filter(([, value]) => value))}`;
  const time = await answerTime();
  const people = await staff();
  return `<nav class="tabs">${tab('', t('Do zrobienia'), (counts.get('new') ?? 0) + (counts.get('open') ?? 0))}${tab('waiting', STATUS.waiting, counts.get('waiting'))}${tab('solved', STATUS.solved)}${tab('all', t('Wszystkie'))}${tab('spam', STATUS.spam, counts.get('spam'))}</nav>
    <form method="get" class="inline">${chosen ? `<input type="hidden" name="status" value="${e(chosen)}">` : ''}<input type="search" name="q" value="${e(search)}" aria-label="${t('Szukaj')}" placeholder="${t('Szukaj w zgłoszeniach')}"><label class="check"><input type="checkbox" name="mine" value="1"${mine ? ' checked' : ''}> ${t('Tylko moje')}</label><button>${t('Szukaj')}</button></form>${time === null ? '' : `<p class="muted">${e(t('Pierwsza odpowiedź przychodzi zwykle po: {time} (ostatnie 30 dni).', { time: minutes(time) }))}</p>`}
    ${
      rows.length
        ? `<form method="post"><div class="table-wrap"><table class="list"><thead><tr><th class="check"><input type="checkbox" data-check-all aria-label="${t('Zaznacz wszystkie')}"></th><th>${t('Temat')}</th><th>${t('Kto')}</th><th>${t('Stan')}</th><th>${t('Prowadzi')}</th><th>${t('Zmiana')}</th></tr></thead><tbody>${rows
            .slice(0, 50)
            .map(
              (row) =>
                `<tr><td class="check"><input type="checkbox" name="ids" value="${row.id}" aria-label="${e(t('Zaznacz: {title}', { title: row.subject }))}"></td><td><a href="?id=${row.id}">#${row.id} ${e(row.subject)}</a>${row.urgent ? ` <span class="status bad">${t('Pilne')}</span>` : ''}${row.topic ? `<br><small class="muted">${e(row.topic)}</small>` : ''}</td><td>${e(row.name)}<br><small class="muted">${e(row.email)}</small></td><td>${mark(row.status)}</td><td>${e(row.keeper ?? '')}</td><td class="num">${when(row.updated_at)}</td></tr>`,
            )
            .join(
              '',
            )}</tbody></table></div><div class="form-foot"><select name="to" aria-label="${t('Co zrobić z zaznaczonymi')}"><option value="solved">${t('Załatwione')}</option>${people.map((one) => `<option value="u${one.id}">${e(t('Prowadzi: {name}', { name: one.name }))}</option>`).join('')}<option value="spam">${t('To spam')}</option>${chosen === 'spam' ? `<option value="open">${t('To nie spam')}</option><option value="drop">${t('Usuń na zawsze')}</option>` : ''}</select><button name="_action" value="many">${t('Zastosuj')}</button></div></form>`
        : `<div class="panel empty">${chosen ? t('Nie ma tu zgłoszeń.') : t('Wszystko załatwione.')}</div>`
    }
    ${page > 1 || rows.length > 50 ? `<nav class="pager">${page > 1 ? `<a class="button" href="${e(link(page - 1))}">${t('Wstecz')}</a>` : ''}${rows.length > 50 ? `<a class="button" href="${e(link(page + 1))}">${t('Dalej')}</a>` : ''}</nav>` : ''}
    <div class="form-foot"><a class="button" href="?new">${t('Zapisz zgłoszenie za kogoś')}</a>${hasMailbox() ? `<form method="post"><button name="_action" value="mailbox" data-busy>${t('Sprawdź skrzynkę teraz')}</button></form>` : ''}</div>`;
}
/** Puts a prepared answer under what is already written. */
const READY =
  "document.getElementById('r_ready').addEventListener('change', ({ target }) => { if (!target.value) return; const text = document.getElementById('r_text'); text.value = (text.value ? text.value + '\\n\\n' : '') + target.value; target.value = ''; text.focus(); });";
async function oneScreen(ticket: Ticket, name: string): Promise<string> {
  const [entries, people] = [await entriesOf(ticket.id, true), await staff()];
  const earlier = await all<Ticket>(
    "SELECT * FROM {hd_tickets} WHERE email = ? AND id <> ? AND status <> 'spam' ORDER BY id DESC LIMIT 10",
    ticket.email,
    ticket.id,
  );
  const ready = (Array.isArray(settingsOf().replies) ? settingsOf().replies : []).filter((row: any) => row?.title && row?.text);
  const own = markOf(ticket.id);
  return `<p><a href="?">${t('Wszystkie zgłoszenia')}</a></p><div class="hd-admin"><div><h2>${e(ticket.subject)}</h2><p>${mark(ticket.status)}${ticket.urgent ? ` <span class="status bad">${t('Pilne')}</span>` : ''} <span class="muted">#${ticket.id}${ticket.topic ? `, ${e(ticket.topic)}` : ''}</span></p>
    <ol class="hd-entries">${entries.map((entry) => `<li class="panel is-${entry.kind}"><p><b>${e(entry.author)}</b> <small class="muted">${when(entry.created_at)}${entry.kind === 'note' ? `, ${t('notatka, klient jej nie widzi')}` : ''}</small></p><div>${htmlOf(entry.text)}</div>${filesHtml(entry.files, entry.id, own)}</li>`).join('')}</ol>
    <form method="post" enctype="multipart/form-data" class="panel" data-guard><input type="hidden" name="id" value="${ticket.id}">${ready.length ? `<p><label class="label" for="r_ready">${t('Gotowa odpowiedź')}</label><select id="r_ready"><option value="">${t('Wybierz')}</option>${ready.map((row: any) => `<option value="${e(fillReply(String(row.text), ticket, name))}">${e(row.title)}</option>`).join('')}</select></p>${panelScript(READY)}` : ''}<label class="label" for="r_text">${t('Wiadomość')}</label><textarea id="r_text" name="text" rows="7" required></textarea><p><label class="label" for="r_files">${t('Załączniki')}</label><input id="r_files" type="file" name="files" multiple></p><div class="form-foot"><button class="primary" name="_action" value="reply">${t('Odpowiedz')}</button><button name="_action" value="finish">${t('Odpowiedz i zamknij')}</button><button name="_action" value="note">${t('Dodaj notatkę dla zespołu')}</button></div></form></div>
    <aside><form method="post" class="panel"><input type="hidden" name="id" value="${ticket.id}">${field('t_status', 'Stan', `<select id="t_status" name="status">${(Object.entries(STATUS) as [Status, string][]).map(([value, label]) => `<option value="${value}"${value === ticket.status ? ' selected' : ''}>${e(label)}</option>`).join('')}</select>`)}${field('t_keeper', 'Prowadzi', `<select id="t_keeper" name="keeper"><option value="">${t('Nikt')}</option>${people.map((one) => `<option value="${one.id}"${one.id === ticket.assignee_id ? ' selected' : ''}>${e(one.name)}</option>`).join('')}</select>`)}${topicsOf().length ? field('t_topic', 'Czego dotyczy', `<select id="t_topic" name="topic"><option value=""></option>${[...new Set([...topicsOf(), ...(ticket.topic ? [ticket.topic] : [])])].map((topic) => `<option${topic === ticket.topic ? ' selected' : ''}>${e(topic)}</option>`).join('')}</select>`) : ''}<p><label class="check"><input type="checkbox" name="urgent" value="1"${ticket.urgent ? ' checked' : ''}> ${t('Pilne')}</label></p><div class="form-foot"><button name="_action" value="save">${t('Zapisz')}</button></div></form>
    <section class="panel"><h2>${e(ticket.name)}</h2><p><a href="mailto:${e(ticket.email)}">${e(ticket.email)}</a></p>${ticket.rating === null ? '' : `<p>${t('Ocena')}: <strong>${ticket.rating ? t('Dobrze') : t('Słabo')}</strong></p>`}${earlier.length ? `<h3>${t('Inne zgłoszenia')}</h3><ul class="plain-list">${earlier.map((one) => `<li><a href="?id=${one.id}">#${one.id} ${e(one.subject)}</a>${mark(one.status)}</li>`).join('')}</ul>` : ''}</section></aside></div>
    <style>.hd-admin{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:20px}.hd-admin h2{margin:0 0 10px}.hd-admin>div>p{margin:0 0 16px}.hd-admin .panel+.panel,.hd-entries+form,.hd-entries .panel{margin-top:14px}.hd-admin aside .label{margin-top:14px}.hd-admin aside form>div:first-of-type .label{margin-top:0}.hd-admin textarea{width:100%}.hd-entries{margin:0;padding:0;list-style:none}.hd-entries li>div{overflow-wrap:anywhere}.hd-entries .is-note{border-style:dashed}.hd-entries .is-staff{border-inline-start:3px solid var(--accent)}@media(max-width:900px){.hd-admin{grid-template-columns:minmax(0,1fr)}}</style>`;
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
async function statusScreen(params: URLSearchParams): Promise<string> {
  const rows = (
    await all('SELECT * FROM {hd_incidents} ORDER BY CASE WHEN ended_at IS NULL THEN 0 ELSE 1 END, started_at DESC LIMIT 100')
  ).map(incidentOf);
  const services = servicesOf();
  const options = (values: Record<string, string>, chosen: string): string =>
    Object.entries(values)
      .map(([value, label]) => `<option value="${value}"${value === chosen ? ' selected' : ''}>${e(label)}</option>`)
      .join('');
  const one = rows.find((row) => row.id === Number(params.get('id')));
  const form = `<form method="post" class="panel"><h2>${one ? e(one.title) : t('Zgłoś problem albo zaplanowane prace')}</h2>${one ? `<input type="hidden" name="id" value="${one.id}">` : ''}<div class="fields rows">${one ? '' : field('i_title', 'Tytuł', '<input id="i_title" name="title" required maxlength="190">')}${field('i_state', 'Stan', `<select id="i_state" name="state">${options(STATE, one?.state ?? 'looking')}</select>`)}${field('i_impact', 'Co się dzieje', `<select id="i_impact" name="impact">${options(IMPACT, one?.impact ?? 'part')}</select>`)}${one ? '' : field('i_start', 'Początek', '<input id="i_start" name="start" type="datetime-local">')}${field('i_text', 'Co napisać klientom', '<textarea id="i_text" name="text" rows="4" required maxlength="5000"></textarea>')}</div>${services.length ? `<p class="label">${t('Których usług dotyczy')}</p><p role="group" aria-label="${t('Których usług dotyczy')}">${services.map((service) => `<label class="check"><input type="checkbox" name="services" value="${e(service.name)}"${one?.services.includes(service.name) ? ' checked' : ''}> ${e(service.name)}</label>`).join(' ')}</p>` : `<p class="muted">${t('Listę usług ułożysz w ustawieniach wtyczki.')}</p>`}<div class="form-foot"><button class="primary" name="_action" value="save">${one ? t('Dodaj aktualizację') : t('Opublikuj')}</button></div></form>`;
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
  const filesOf = async (form: FormData): Promise<Kept[]> =>
    await Promise.all(
      form
        .getAll('files')
        .filter((file): file is File => file instanceof File && file.size > 0)
        .slice(0, 5)
        .map(async (file) => {
          const kept = await keepFile(file.name, Buffer.from(await file.arrayBuffer()));
          if (!kept) throw new Error(t('Tego pliku nie można dodać: {name}', { name: file.name }));
          return kept;
        }),
    );
  const reply = async (form: FormData, user: { id: number; name: string }, next?: Status): Promise<string> => {
    const [ticket, text] = [await ticketOf(form), read(form, 'text', 60_000)];
    if (!text) throw new Error('Napisz wiadomość.');
    const files = await filesOf(form);
    await addEntry(ticket, { kind: 'staff', author: user.name, userId: user.id, text, files }, next);
    await tellAnswer(ticket, text, user.name, files);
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
  };
  api.addScreen({
    slug: 'tickets',
    label: 'Zgłoszenia klientów',
    icon: 'inbox',
    capability: 'support',
    group: 'content',
    render: async ({ params, user }) => {
      const ticket = params.get('id') ? await findTicket(Number(params.get('id'))) : null;
      return ticket ? oneScreen(ticket, user.name) : params.has('new') ? newScreen() : listScreen(params, user.id);
    },
    actions: {
      reply: (form, { user }) => reply(form, user),
      finish: (form, { user }) => reply(form, user, 'solved'),
      note: async (form, { user }) => {
        const [ticket, text] = [await ticketOf(form), read(form, 'text', 60_000)];
        if (!text) throw new Error('Napisz wiadomość.');
        await addEntry(ticket, { kind: 'note', author: user.name, userId: user.id, text, files: await filesOf(form) });
        return 'Notatka dodana.';
      },
      save: async (form, { user }) => {
        const ticket = await ticketOf(form);
        const keeper = Number(form.get('keeper')) || null;
        if (keeper && !can((await findUser(keeper)) ?? null, 'support')) throw new Error('Ta osoba nie ma dostępu do zgłoszeń.');
        const status = read(form, 'status', 10);
        if (Object.hasOwn(STATUS, status)) await move(ticket, status as Status);
        await run(
          'UPDATE {hd_tickets} SET assignee_id = ?, urgent = ?, topic = ? WHERE id = ?',
          keeper,
          Number(form.has('urgent')),
          form.has('topic') ? read(form, 'topic', 190) : ticket.topic,
          ticket.id,
        );
        if (keeper && keeper !== ticket.assignee_id && keeper !== user.id)
          await tellStaff(
            { ...ticket, assignee_id: keeper },
            t('Zgłoszenie dla Ciebie: {subject}', { subject: ticket.subject }, mainLanguage()),
          );
        return 'Zapisane.';
      },
      many: async (form) => {
        const [ids, to] = [form.getAll('ids').map(Number).filter(Boolean), read(form, 'to', 20)];
        if (!ids.length) throw new Error('Zaznacz co najmniej jedną pozycję.');
        const keeper = /^u(\d+)$/.exec(to)?.[1];
        if (keeper && !can((await findUser(Number(keeper))) ?? null, 'support')) throw new Error('Ta osoba nie ma dostępu do zgłoszeń.');
        for (const id of ids) {
          const ticket = await findTicket(id);
          if (!ticket) continue;
          if (to === 'drop') {
            if (ticket.status === 'spam') await dropTicket(id);
          } else if (keeper) await run('UPDATE {hd_tickets} SET assignee_id = ? WHERE id = ?', Number(keeper), id);
          else if (['solved', 'spam', 'open'].includes(to)) await move(ticket, to as Status);
        }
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
    label: 'Oceny artykułów',
    icon: 'star',
    capability: 'support',
    group: 'content',
    render: () => opinionsScreen(),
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
          return 'Aktualizacja dodana.';
        }
        const title = read(form, 'title', 190);
        if (!title) throw new Error('Podaj tytuł.');
        const start = read(form, 'start', 16);
        const { iso, moment } = await import('../booking/time');
        const { option } = await import('@/core/options');
        await insert('hd_incidents', {
          title,
          state,
          impact,
          services,
          updates: JSON.stringify([update]),
          started_at: /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start) ? iso(moment(start, option('timezone'))) : now(),
          ended_at: state === 'solved' ? now() : null,
        });
        return 'Zdarzenie opublikowane.';
      },
      drop: async (form) => {
        await run('DELETE FROM {hd_incidents} WHERE id = ?', Number(form.get('id')));
        return 'Zdarzenie usunięte.';
      },
    },
  });
}
