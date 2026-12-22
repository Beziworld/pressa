import { judge, trapHtml, visitorKey } from '@/core/antispam';
import { mainLanguage, t } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { formatDate } from '@/core/posts';
import { pluginSettings, type Plugin } from '@/core/plugins';
import { escapeHtml, slugify } from '@/core/util';

interface Input { label: string; type: string; required: boolean; options: string }
interface Form { title: string; slug: string; recipient: string; button: string; thanks: string; inputs: Input[] }
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const lines = (value: string): string[] => String(value ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
const THANKS = 'Dziękujemy. Odpowiemy najszybciej, jak to możliwe.';
/** The form every site starts with, in the language of whoever looks at it. */
const contact = (): Form => ({
  title: t('Kontakt'), slug: 'kontakt', recipient: '', button: t('Wyślij wiadomość'), thanks: t(THANKS),
  inputs: [{ label: t('Imię i nazwisko'), type: 'text', required: true, options: '' }, { label: t('E-mail'), type: 'email', required: true, options: '' }, { label: t('Wiadomość'), type: 'textarea', required: true, options: '' }],
});

export default {
  slug: 'forms', name: 'Formularze', version: '1.0.0', author: 'Beziworld Custom Development',
  description: 'Formularze składane z pól, zgłoszenia w panelu, powiadomienia e-mail i ochrona przed spamem.',
  needs: { mail: true, schedule: true },
  settings: [{ title: 'Formularze', help: 'Formularz wstawisz blokiem „Formularz” albo kodem [formularz id="kontakt"].', fields: [
    { name: 'forms', label: 'Formularze', type: 'repeater', button: 'Dodaj formularz', get default() { return [contact()]; }, fields: [
      { name: 'title', label: 'Nazwa', type: 'text', required: true }, { name: 'slug', label: 'Identyfikator', type: 'text', help: 'Puste: utworzymy z nazwy.' },
      { name: 'recipient', label: 'Powiadomienia na adres', type: 'email', help: 'Puste: adres administracyjny.' }, { name: 'button', label: 'Tekst przycisku', type: 'text', get default() { return t('Wyślij'); } },
      { name: 'thanks', label: 'Komunikat po wysłaniu', type: 'textarea', get default() { return t(THANKS); } },
      { name: 'inputs', label: 'Pola formularza', type: 'repeater', button: 'Dodaj pole', fields: [
        { name: 'label', label: 'Etykieta', type: 'text', required: true },
        { name: 'type', label: 'Rodzaj', type: 'select', required: true, default: 'text', options: { text: 'Krótki tekst', textarea: 'Dłuższy tekst', email: 'E-mail', tel: 'Telefon', number: 'Liczba', date: 'Data', select: 'Lista wyboru', checkboxes: 'Wybór kilku opcji', checkbox: 'Zgoda (pole do zaznaczenia)' } },
        { name: 'required', label: 'Wymagane', type: 'toggle' }, { name: 'options', label: 'Opcje', type: 'textarea', help: 'Jedna w wierszu.', when: { field: 'type', is: ['select', 'checkboxes'] } },
      ] },
    ] },
    { name: 'keep_days', label: 'Usuwaj zgłoszenia po (dni)', type: 'number', default: 365, min: 1, max: 3650 },
  ] }],
  register(api) {
    const forms = (): Form[] => (pluginSettings('forms').forms as Form[]).map((form) => ({ ...form, slug: slugify(form.slug || form.title), inputs: form.inputs ?? [] }));
    const find = (slug: string): Form | undefined => forms().find((form) => form.slug === slug);
    const tell = (text: string, values?: Record<string, string>): string => t(text, values, mainLanguage());
    const say = (text: string): string => escapeHtml(t(text));
    api.addStrings(() => forms().flatMap((form) => [form.button, form.thanks, ...form.inputs.flatMap((input) => [input.label, ...lines(input.options)])]));

    const render = (slug: string): string => {
      const form = find(slug);
      if (!form) return '';
      const id = `form-${form.slug}`;
      const inputs = form.inputs.map((input, index) => {
        const attributes = `id="${id}-${index}" name="f${index}"${input.required ? ' required' : ''}`;
        const label = `${say(input.label)}${input.required ? '' : ` <small>(${say('opcjonalnie')})</small>`}`;
        if (input.type === 'checkbox') return `<p class="form-check"><input type="checkbox" value="Tak" ${attributes}><label for="${id}-${index}">${label}</label></p>`;
        if (input.type === 'checkboxes') return `<fieldset class="form-choices"><legend>${label}</legend>${lines(input.options).map((line, at) => `<p class="form-check"><input type="checkbox" id="${id}-${index}-${at}" name="f${index}" value="${escapeHtml(line)}"><label for="${id}-${index}-${at}">${say(line)}</label></p>`).join('')}</fieldset>`;
        const control = input.type === 'textarea' ? `<textarea rows="6" maxlength="10000" ${attributes}></textarea>`
          : input.type === 'select' ? `<select ${attributes}><option value="">${say('Wybierz')}</option>${lines(input.options).map((line) => `<option value="${escapeHtml(line)}">${say(line)}</option>`).join('')}</select>`
            : `<input type="${escapeHtml(input.type)}" maxlength="500" ${attributes}${input.type === 'email' ? ' autocomplete="email"' : input.type === 'tel' ? ' autocomplete="tel"' : ''}>`;
        return `<div class="form-field"><label for="${id}-${index}">${label}</label>${control}</div>`;
      }).join('');
      return `<form class="pressa-form" id="${id}" method="post" action="/pressa/forms/send"><p class="form-message is-ok" id="${id}-ok" role="status">${say(form.thanks || THANKS)}</p><p class="form-message is-error" id="${id}-error" role="alert">${say('Nie udało się wysłać formularza. Sprawdź pola i spróbuj ponownie za chwilę.')}</p>${inputs}${trapHtml('form')}<input type="hidden" name="form" value="${form.slug}"><button>${say(form.button || 'Wyślij')}</button></form>`;
    };
    api.addShortcode('formularz', ({ id = 'kontakt' }) => render(id));
    api.addBlock({ name: 'form', label: 'Formularz', icon: 'form', category: 'dynamic', description: 'Formularz utworzony w ustawieniach wtyczki.', keywords: 'kontakt zapytanie', fields: [{ name: 'form', label: 'Identyfikator formularza', type: 'text', default: 'kontakt' }], render: (attributes) => render(attributes.form) });

    api.addRoute('send', async ({ request, url, address }) => {
      if (request.method !== 'POST') return new Response(null, { status: 302, headers: { Location: '/' } });
      const data = await request.formData();
      const read = (name: string): string => { const value = data.get(name); return typeof value === 'string' ? value.trim() : ''; };
      const form = find(read('form'));
      const referer = request.headers.get('referer') ?? '';
      const back = URL.canParse(referer) && new URL(referer).host === (request.headers.get('host') ?? url.host) ? new URL(referer).pathname + new URL(referer).search : '/';
      const finish = (state: string): Response => new Response(null, { status: 303, headers: { Location: `${back}#form-${form?.slug ?? ''}-${state}` } });
      if (!form) return finish('error');
      const verdict = judge('form', read);
      if (verdict !== 'human') return finish(verdict === 'bot' ? 'ok' : 'error');
      const values = form.inputs.map((input, index) => ({ label: input.label, value: input.type === 'checkboxes' ? lines(input.options).filter((line) => data.getAll(`f${index}`).includes(line)).join(', ') : read(`f${index}`).slice(0, input.type === 'textarea' ? 10_000 : 500) }));
      const invalid = form.inputs.some((input, index) => {
        const { value } = values[index];
        return value ? (input.type === 'email' && !EMAIL.test(value)) || (input.type === 'select' && !lines(input.options).includes(value)) : input.required;
      });
      const ref = visitorKey('form', address);
      if (invalid || (await api.records.count('entry', { ref, since: new Date(Date.now() - 6e5).toISOString() })) >= 5) return finish('error');
      await api.records.add('entry', { form: form.title, values }, ref);
      const to = form.recipient || option('admin_email');
      const sender = values[form.inputs.findIndex((input) => input.type === 'email')]?.value;
      if (to) sendMail({ to, subject: tell('{title}: nowe zgłoszenie', { title: form.title }), replyTo: sender || undefined, html: `<p>${escapeHtml(tell('Nowe zgłoszenie z formularza „{title}”.', { title: form.title }))}</p>${values.map((item) => `<p><strong>${escapeHtml(item.label)}</strong><br>${escapeHtml(item.value || tell('bez odpowiedzi')).replace(/\n/g, '<br>')}</p>`).join('')}` }).catch((error) => console.error('[mail]', error.message));
      return finish('ok');
    });
    const ofPerson = async (email: string) => {
      const found = [];
      for (let page = 1; ; page++) {
        const list = await api.records.list<{ form: string; values: { label: string; value: string }[] }>('entry', { page, perPage: 200 });
        found.push(...list.filter((entry) => entry.data.values.some((item) => item.value.toLowerCase() === email)));
        if (list.length < 200) return found;
      }
    };
    api.addFilter('personal.export', async (data, email) => ({ ...data, forms: (await ofPerson(email)).map((entry) => ({ ...entry.data, created_at: entry.created_at })) }));
    api.addAction('personal.erase', async (email, removed) => { const list = await ofPerson(email); for (const entry of list) await api.records.remove(entry.id); removed(list.length); });
    api.addCapability({ name: 'view_entries', label: 'Zgłoszenia z formularzy' });
    api.schedule('prune', 'Usuwanie starych zgłoszeń', () => api.records.prune('entry', new Date(Date.now() - api.settings().keep_days * 864e5).toISOString())).dailyAt('03:20');
    api.addScreen({
      slug: 'entries', label: 'Zgłoszenia', icon: 'form', capability: 'view_entries', group: 'content',
      actions: { remove: async (form) => { await api.records.remove(Number(form.get('id'))); return 'Zgłoszenie usunięte.'; } },
      render: async ({ params }) => {
        const total = await api.records.count('entry');
        const page = Math.max(1, Number(params.get('page')) || 1);
        const entries = await api.records.list<{ form: string; values: { label: string; value: string }[] }>('entry', { page, perPage: 25 });
        if (!entries.length) return `<div class="panel empty">${t('Nikt nie wysłał jeszcze formularza.')}</div>`;
        const cards = entries.map((entry) => `<section class="panel"><div class="panel-head"><h2>${escapeHtml(entry.data.form)}</h2><small>${formatDate(entry.created_at, { dateStyle: 'medium', timeStyle: 'short' })}</small></div><dl class="answers">${entry.data.values.map((item) => `<div><dt>${escapeHtml(item.label)}</dt><dd>${EMAIL.test(item.value) ? `<a href="mailto:${escapeHtml(item.value)}">${escapeHtml(item.value)}</a>` : escapeHtml(item.value || t('bez odpowiedzi')).replace(/\n/g, '<br>')}</dd></div>`).join('')}</dl><form method="post" class="form-foot"><input type="hidden" name="id" value="${entry.id}"><button class="plain danger" name="_action" value="remove" data-confirm-text="${t('Usunąć zgłoszenie na stałe?')}">${t('Usuń')}</button></form></section>`).join('');
        const pages = Math.ceil(total / 25);
        return `<div class="stack">${cards}</div>${pages > 1 ? `<nav class="pager" aria-label="${t('Strony')}">${page > 1 ? `<a href="?page=${page - 1}">${t('Poprzednia')}</a>` : ''}<span>${t('Strona {page} z {pages}', { page, pages })}</span>${page < pages ? `<a href="?page=${page + 1}">${t('Następna')}</a>` : ''}</nav>` : ''}`;
      },
    });
  },
} satisfies Plugin;
