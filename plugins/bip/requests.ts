import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import type { Plugin, PluginApi } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { dayText, EMAIL, go, isDay, later, say, today } from '../shared/entry';
import { ownPath, publicForms } from '../shared/public-form';

/**
 * Requests for public information that is not in the bulletin. The act of 6 September 2001 gives
 * fourteen days for an answer, lets the office put it off to two months from the request once it
 * has told the person why, and forbids asking what the information is for. The form therefore asks
 * only for what is needed to give the answer.
 */
export const REQUEST_TABLES: NonNullable<Plugin['tables']> = {
  requests: {
    columns: {
      what: 'long',
      way: 'text',
      name: 'text',
      email: 'text',
      address: 'long',
      language: 'text',
      status: 'text',
      due: 'text',
      note: 'long',
      created_at: 'date',
      closed_at: 'date',
    },
    index: ['status', 'email'],
  },
};
type Status = 'new' | 'later' | 'done' | 'refused' | 'dropped';
export interface Application {
  id: number;
  what: string;
  way: string;
  name: string;
  email: string;
  address: string;
  language: string;
  status: Status;
  due: string;
  note: string;
  created_at: string;
  closed_at: string | null;
}
const WAYS: Record<string, () => string> = {
  email: () => t('E-mailem'),
  post: () => t('Pocztą, na papierze'),
  visit: () => t('Obejrzę na miejscu'),
};
const STATUSES: Record<Status, [string, () => string]> = {
  new: ['pending', () => t('Czeka na odpowiedź')],
  later: ['pending', () => t('Termin przesunięty')],
  done: ['ok', () => t('Załatwiony')],
  refused: ['off', () => t('Odmowa')],
  dropped: ['off', () => t('Wycofany')],
};
const OPEN = ['new', 'later'];
const FIELDS = ['what', 'way', 'name', 'email', 'address'];
const zoneDay = (): string => today(option('timezone'));
/** The last day two months after the request, or the last day of a shorter month. */
export function latest(from: string): string {
  const [year, month, day] = from.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
  return new Date(Date.UTC(year, month + 1, Math.min(day, last))).toISOString().slice(0, 10);
}
const receivedOn = (one: Application): string =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: option('timezone') }).format(new Date(one.created_at));
export const numberOf = (one: Pick<Application, 'id' | 'created_at'>): string => `${one.id}/${one.created_at.slice(0, 4)}`;
const lines = (text: string): string => escapeHtml(text).replace(/\n/g, '<br>');

/** Adds the form and its screen. The answer counts requests that wait beyond their day. */
export function addRequests(api: PluginApi): () => Promise<number> {
  const table = () => api.table('requests');
  const forms = publicForms(api, 'bip', {
    ok: () => say('Wniosek dotarł. Potwierdzenie z numerem wysłaliśmy e-mailem.'),
    sent: () => say('Wniosek dotarł. Odpowiemy najpóźniej w ciągu 14 dni.'),
  });
  forms.uncached(['bip-request']);
  const office = (): string => String(api.settings().ask_to || option('admin_email'));
  /** A letter to the person, in the language in which the request was written. */
  const tell = async (one: Application, subject: () => string, html: () => string): Promise<boolean> =>
    !!one.email &&
    (await withLanguage(one.language || mainLanguage(), true, async () =>
      sendMail({ to: one.email, subject: subject(), html: html(), replyTo: office() }).then(
        () => true,
        (error) => {
          console.error('[bip]', error.message);
          return false;
        },
      ),
    ));

  api.addBlock({
    name: 'bip-request',
    label: 'Wniosek o informację publiczną',
    icon: 'form',
    category: 'dynamic',
    description: 'Formularz dla informacji, których nie ma w BIP. Włącz go w ustawieniach wtyczki.',
    keywords: 'bip wniosek dostęp informacja publiczna',
    fields: [],
    render: async () => {
      if (!api.settings().ask) return '';
      const typed = await forms.typed();
      const way = typed('way', 'email');
      return `<div id="wniosek">${forms.note()}<form class="kit-form" method="post" action="/pressa/bip/request"><label>${say('Jakiej informacji potrzebujesz?')}<textarea name="what" rows="6" required maxlength="5000">${typed('what')}</textarea></label><fieldset><legend>${say('Jak ją przekazać')}</legend>${Object.entries(
        WAYS,
      )
        .map(
          ([name, label]) =>
            `<label class="kit-tick"><input type="radio" name="way" value="${name}"${name === way ? ' checked' : ''}>${escapeHtml(label())}</label>`,
        )
        .join(
          '',
        )}</fieldset><div class="kit-two"><label>${say('E-mail')}<input name="email" type="email" maxlength="200" autocomplete="email" value="${typed('email')}"></label><label>${say('Imię i nazwisko albo nazwa')}<input name="name" maxlength="200" autocomplete="name" value="${typed('name')}"></label></div><label>${say('Adres do wysyłki')}<textarea name="address" rows="3" maxlength="500" autocomplete="street-address">${typed('address')}</textarea></label><p>${say('Podaj e-mail albo adres, żebyśmy mogli odpowiedzieć. Nie musisz pisać, po co Ci ta informacja. Odpowiadamy najpóźniej w ciągu 14 dni, a gdy potrzebujemy więcej czasu, napiszemy dlaczego.')}</p>${forms.guard()}${forms.origin()}<button>${say('Wyślij wniosek')}</button></form></div>`;
    },
  });
  api.addRoute('request', async ({ request, address }) => {
    if (request.method !== 'POST' || !api.settings().ask) return go('/');
    const { read, problem } = await forms.open(request, address);
    const back = ownPath(read('page', 300));
    const [what, email, where] = [read('what', 5000), read('email').toLowerCase(), read('address', 500)];
    const way = Object.hasOwn(WAYS, read('way')) ? read('way') : 'email';
    const reachable = (email || where) && (!email || EMAIL.test(email)) && (way !== 'email' || email) && (way !== 'post' || where);
    if (problem || !what || !reachable) return forms.refuse(back, problem || 'data', read, FIELDS, '#wniosek');
    const at = new Date().toISOString();
    const values = {
      what,
      way,
      name: read('name'),
      email,
      address: where,
      language: language(),
      status: 'new' as const,
      due: later(zoneDay(), 14),
      note: '',
      created_at: at,
      closed_at: null,
    };
    const one: Application = { ...values, id: await table().insert(values) };
    const told = await tell(
      one,
      () => t('Twój wniosek o informację publiczną, numer {number}', { number: numberOf(one) }),
      () =>
        `<p>${say('Wniosek dotarł. Odpowiemy najpóźniej {date}, a gdy potrzebujemy więcej czasu, napiszemy dlaczego.', { date: dayText(one.due) })}</p><blockquote>${lines(what)}</blockquote>`,
    );
    await sendMail({
      to: office(),
      topic: 'bip',
      ...(email ? { replyTo: email } : {}),
      subject: t('Wniosek o informację publiczną {number}, odpowiedź do {date}', { number: numberOf(one), date: one.due }, mainLanguage()),
      html: `<p>${lines(what)}</p><p><a href="${siteUrl(`/admin/x/bip/requests?id=${one.id}`)}">${escapeHtml(t('Otwórz', {}, mainLanguage()))}</a></p>`,
    }).catch((error) => console.error('[bip]', error.message));
    return go(`${back}?problem=${told ? 'ok' : 'sent'}#wniosek`);
  });

  /* The panel */
  const find = async (id: unknown): Promise<Application> => {
    const [one] = (await table().find({ id: Number(id) || 0 }, { limit: 1 })) as unknown as Application[];
    if (!one) throw new Error('Nie ma już tego wniosku.');
    return one;
  };
  const open = async (id: unknown): Promise<Application> => {
    const one = await find(id);
    if (!OPEN.includes(one.status)) throw new Error('Ten wniosek jest już załatwiony.');
    return one;
  };
  const badge = (one: Application): string => {
    const [look, label] = STATUSES[one.status];
    const late = OPEN.includes(one.status) && one.due < zoneDay();
    return `<span class="status ${late ? 'bad' : look}">${late ? say('Po terminie') : escapeHtml(label())}</span>`;
  };
  const card = (one: Application): string => {
    const received = receivedOn(one);
    const waiting = OPEN.includes(one.status);
    const rows: [string, string][] = [
      [t('Otrzymany'), formatDate(one.created_at, { dateStyle: 'long', timeStyle: 'short' })],
      [t('Odpowiedź do'), isDay(one.due) ? dayText(one.due) : ''],
      [t('Jak przekazać'), WAYS[one.way]?.() ?? ''],
      [t('Kto'), one.name],
      [t('E-mail'), one.email],
      [t('Adres'), one.address],
    ];
    return `<p><a href="/admin/x/bip/requests">${say('Wszystkie wnioski')}</a></p><section class="panel"><h2>${say('Wniosek {number}', { number: numberOf(one) })} ${badge(one)}</h2><p>${lines(one.what)}</p><div class="table-wrap"><table class="list"><tbody>${rows
      .filter(([, value]) => value)
      .map(([label, value]) => `<tr><th scope="row">${escapeHtml(label)}</th><td>${lines(value)}</td></tr>`)
      .join('')}</tbody></table></div>${one.note ? `<h3>${say('Odpowiedź i uwagi')}</h3><p>${lines(one.note)}</p>` : ''}</section>${
      waiting
        ? `<form method="post" class="panel" data-guard><input type="hidden" name="id" value="${one.id}"><h2>${say('Załatw wniosek')}</h2><div class="fields"><div><label class="label" for="r_note">${say('Odpowiedź albo uwaga')}</label><textarea id="r_note" name="note" rows="6" maxlength="20000"></textarea><p class="help">${one.email ? say('Wyślemy ją na adres {email} i zapiszemy przy wniosku.', { email: one.email }) : say('Nie znamy adresu e-mail, więc tylko zapiszemy ją przy wniosku. Odpowiedź wyślij pocztą.')}</p></div></div><div class="form-foot"><button class="primary" name="_action" value="answer">${say('Odpowiedz i zamknij')}</button><button name="_action" value="refuse">${say('Odmowa')}</button><button name="_action" value="drop">${say('Wycofany przez wnioskodawcę')}</button></div><p class="muted">${say('Odmowa wymaga decyzji, więc wydaj ją poza panelem. Tu zapisujemy tylko wynik.')}</p></form>
        <form method="post" class="panel"><input type="hidden" name="id" value="${one.id}"><h2>${say('Przesuń termin')}</h2><p class="muted">${say('Napisz do wnioskodawcy przed upływem 14 dni. Nowy termin może przypaść najpóźniej {date}.', { date: dayText(latest(received)) })}</p><div class="fields rows"><div><label class="label" for="r_due">${say('Nowy termin')}</label><input type="date" id="r_due" name="due" required min="${later(one.due, 1)}" max="${latest(received)}"></div><div><label class="label" for="r_why">${say('Powód')}</label><input id="r_why" name="why" required maxlength="500"></div></div><div class="form-foot"><button name="_action" value="later">${say('Przesuń i napisz')}</button></div></form>`
        : `<form method="post" class="panel"><input type="hidden" name="id" value="${one.id}"><div class="form-foot"><button class="danger" name="_action" value="remove" data-confirm-text="${say('Usunąć wniosek razem z danymi tej osoby?')}">${say('Usuń wniosek')}</button></div></form>`
    }`;
  };
  const close = async (id: unknown, status: Status, note: string): Promise<Application> => {
    const one = await open(id);
    await table().update({ id: one.id }, { status, note, closed_at: new Date().toISOString() });
    return one;
  };
  api.addScreen({
    slug: 'requests',
    label: 'Wnioski BIP',
    icon: 'mail',
    group: 'content',
    capability: 'publish.bip',
    render: async ({ params }) => {
      if (params.get('id')) {
        const [one] = (await table().find({ id: Number(params.get('id')) || 0 }, { limit: 1 })) as unknown as Application[];
        return one ? card(one) : `<p>${say('Nie ma już tego wniosku.')}</p>`;
      }
      const closed = params.get('show') === 'closed';
      const where = { status: closed ? ['done', 'refused', 'dropped'] : OPEN };
      const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
      const [list, total] = await Promise.all([
        table().find(where, {
          order: closed ? 'id' : 'due',
          down: closed,
          limit: 50,
          offset: (page - 1) * 50,
        }) as unknown as Promise<Application[]>,
        table().count(where),
      ]);
      const link = (to: number): string => `/admin/x/bip/requests?${closed ? 'show=closed&amp;' : ''}page=${to}`;
      return `${api.settings().ask ? '' : `<div class="notice warning"><p>${say('Formularz wniosku jest wyłączony.')} <a href="/admin/plugins/bip">${say('Ustawienia')}</a></p></div>`}<nav class="tabs"><a href="/admin/x/bip/requests"${closed ? '' : ' aria-current="page"'}>${say('Czekające')}</a><a href="/admin/x/bip/requests?show=closed"${closed ? ' aria-current="page"' : ''}>${say('Zamknięte')}</a></nav>${
        list.length
          ? `<div class="table-wrap"><table class="list"><thead><tr><th>${say('Wniosek')}</th><th>${say('Kto')}</th><th>${say('Odpowiedź do')}</th><th>${say('Stan')}</th></tr></thead><tbody>${list
              .map(
                (one) =>
                  `<tr><td><a href="/admin/x/bip/requests?id=${one.id}"><strong>${numberOf(one)}</strong></a><br><small>${escapeHtml(one.what.slice(0, 160))}${one.what.length > 160 ? '...' : ''}</small></td><td>${escapeHtml(one.name || one.email || t('Bez nazwiska'))}</td><td>${isDay(one.due) ? escapeHtml(dayText(one.due)) : ''}</td><td>${badge(one)}</td></tr>`,
              )
              .join('')}</tbody></table></div>`
          : `<div class="panel empty">${closed ? say('Nie ma jeszcze zamkniętych wniosków.') : say('Żaden wniosek nie czeka na odpowiedź.')}</div>`
      }${total > 50 ? `<nav class="pager">${page > 1 ? `<a href="${link(page - 1)}">${say('Poprzednia')}</a>` : ''}<span>${say('Strona {page} z {pages}', { page, pages: Math.ceil(total / 50) })}</span>${page * 50 < total ? `<a href="${link(page + 1)}">${say('Następna')}</a>` : ''}</nav>` : ''}`;
    },
    actions: {
      answer: async (form) => {
        const note = String(form.get('note') ?? '')
          .trim()
          .slice(0, 20000);
        if (!note) throw new Error('Napisz odpowiedź.');
        const one = await open(form.get('id'));
        const told = await tell(
          one,
          () => t('Odpowiedź na wniosek o informację publiczną, numer {number}', { number: numberOf(one) }),
          () => `<p>${lines(note)}</p><p><small>${say('Twój wniosek:')}</small></p><blockquote>${lines(one.what)}</blockquote>`,
        );
        // A letter that did not go leaves the request open, or nobody would know that the person still waits.
        if (one.email && !told) throw new Error('Nie udało się wysłać odpowiedzi. Wniosek dalej czeka.');
        await close(one.id, 'done', note);
        return told ? t('Odpowiedź wysłana.') : t('Wniosek zamknięty. Odpowiedź wyślij pocztą.');
      },
      refuse: async (form) => {
        await close(form.get('id'), 'refused', String(form.get('note') ?? '').slice(0, 20000));
        return t('Zapisana odmowa.');
      },
      drop: async (form) => {
        await close(form.get('id'), 'dropped', String(form.get('note') ?? '').slice(0, 20000));
        return t('Wniosek zamknięty.');
      },
      later: async (form) => {
        const one = await open(form.get('id'));
        const [due, why] = [
          String(form.get('due') ?? ''),
          String(form.get('why') ?? '')
            .trim()
            .slice(0, 500),
        ];
        if (!isDay(due) || due <= one.due || due > latest(receivedOn(one)))
          throw new Error('Wybierz dzień po obecnym terminie i nie później niż dwa miesiące od wniosku.');
        if (!why) throw new Error('Podaj powód.');
        const told = await tell(
          one,
          () => t('Nowy termin odpowiedzi na wniosek numer {number}', { number: numberOf(one) }),
          () => `<p>${say('Odpowiemy najpóźniej {date}.', { date: dayText(due) })}</p><p>${say('Powód: {why}', { why })}</p>`,
        );
        if (one.email && !told) throw new Error('Nie udało się wysłać wiadomości, więc termin się nie zmienił.');
        await table().update({ id: one.id }, { status: 'later', due, note: why });
        return told ? t('Termin przesunięty, wiadomość wysłana.') : t('Termin przesunięty. Zawiadom wnioskodawcę pocztą.');
      },
      remove: async (form) => {
        const one = await find(form.get('id'));
        if (OPEN.includes(one.status)) throw new Error('Najpierw załatw ten wniosek.');
        await table().remove({ id: one.id });
        return t('Wniosek usunięty.');
      },
    },
  });
  api
    .schedule('requests', 'Terminy wniosków BIP', async () => {
      const list = (await table().find(
        { status: OPEN, due: { '<=': later(zoneDay(), 3) } },
        { order: 'due', limit: 100 },
      )) as unknown as Application[];
      if (list.length)
        await sendMail({
          to: office(),
          topic: 'bip',
          subject: t('Wnioski o informację publiczną z bliskim terminem: {count}', { count: list.length }, mainLanguage()),
          html: `<ul>${list.map((one) => `<li><a href="${siteUrl(`/admin/x/bip/requests?id=${one.id}`)}">${numberOf(one)}</a>: ${escapeHtml(one.due)}</li>`).join('')}</ul>`,
        });
    })
    .dailyAt('07:30');
  api.addFilter('personal.export', async (data, email) => ({
    ...data,
    bip_requests: await table().find({ email }, { limit: 1000 }),
  }));
  api.addAction('personal.erase', async (email, removed) => removed(await table().remove({ email })));
  return () => table().count({ status: OPEN, due: { '<': zoneDay() } });
}
