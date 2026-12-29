import { writeWholeSync } from '@/core/whole-file';
import { forgetSender, makeEntry, SENDER, type Making } from './entry';
import { inbox, STATES, type State } from './inbox';
import { addTools } from './tools';
import { countStep, pruneSteps, SENT, stepTitles } from './steps';
import { contentTypes } from '@/core/types';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, rmSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { judge, trapHtml, visitorKey } from '@/core/antispam';
import { botOf } from '@/core/bots';
import { all, dataDir, json, now, run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { isLanguage, language, mainLanguage, t } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { MIME } from '@/core/media';
import { option } from '@/core/options';
import { touchContent } from '@/core/page-cache';
import { findPost, formatDate, meta, permalink, savePost, translationOf } from '@/core/posts';
import { isActive, pluginSettings, type Plugin } from '@/core/plugins';
import { siteUrl } from '@/core/render';
import { examine, hasRoom, isLearned, learn, noteHeld } from '@/core/spam';
import { sureAddress } from '@/core/sure';
import { can } from '@/core/users';
import { escapeHtml, slugify } from '@/core/util';
import { choices, keyOf, nameOf, numbers, sumText, visible, type Input, type Values } from './logic';

const TYPES = (): string[] => contentTypes().map((type) => type.name);
interface Route {
  field: string;
  value: string;
  recipient: string;
}
export type Form = {
  title: string;
  slug: string;
  recipient: string;
  routes?: Route[];
  button: string;
  thanks: string;
  confirm?: boolean;
  confirm_text?: string;
  /** The answers stay in the panel and never travel by mail or to other services. */ quiet?: boolean;
  /** Whether a started form can be finished later. */ save?: boolean;
  /** Whether the address of the page may fill in the fields. */ prefill?: boolean;
  /** The greatest number of entries. */ limit?: number | null;
  /** The last day of taking entries in. */ closes?: string;
  closed_text?: string;
  /** Page shown after sending. */ after?: number | null;
  /** Days of keeping the entries, when other than in general. */ keep?: number | null;
  inputs: Input[];
} & Making;
export interface Answer {
  label: string;
  value: string;
  /** Name of the stored attachment. */ file?: string;
  /** Exact text somebody agreed to, with its mark. */ consent?: string;
  version?: string;
  /** The stored file is a signature drawn by hand. */ signature?: boolean;
}
export interface Entry {
  /** Mark of the answers, by which the same form sent twice is recognised. */ print?: string;
  /** The entry made out of the message, or what stood in the way. */ made?: number;
  problem?: string;
  /** Path of the page it was sent from. */ page?: string;
  form: string;
  slug?: string;
  values: Answer[];
  /** A held entry remembers why, and who was to hear about it. */ held?: string[];
  to?: string[];
  code?: string;
  /** How far the work on it is, and what the team wrote down. */
  state?: State;
  note?: string;
}
/** A form somebody has begun. It is found only by the hash of the token in the link. */
interface Draft {
  slug: string;
  form: string;
  values: Values;
}
const DRAFT_DAYS = 30;
const TOKEN = /^[0-9a-f]{48}$/;
const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');
/** Kinds of fields that may carry a hint. */
const HINTED = 'text textarea email tel number date select radio checkboxes checkbox file signature'.split(' ');
/** Answers that have to be given at the moment of sending. */
const FRESH = ['file', 'signature', 'consent', 'newsletter', 'checkbox', 'calc', 'step'];
const DRAWING = 'data:image/png;base64,';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DRAWING_LIMIT = 300_000;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const CLOSED = 'Ten formularz nie przyjmuje już zgłoszeń.';
const THANKS = 'Dziękujemy. Odpowiemy najszybciej, jak to możliwe.';
/** The form every site starts with, in the language of whoever looks at it. */
const contact = (): Form => ({
  title: t('Kontakt'),
  slug: 'kontakt',
  recipient: '',
  button: t('Wyślij wiadomość'),
  thanks: t(THANKS),
  inputs: [
    { label: t('Imię i nazwisko'), type: 'text', required: true, options: '' },
    { label: t('E-mail'), type: 'email', required: true, options: '' },
    { label: t('Wiadomość'), type: 'textarea', required: true, options: '' },
  ],
});

/** The day it is in the time zone of the site. */
const today = (): string => new Date().toLocaleDateString('sv-SE', { timeZone: option('timezone') });
/** Entries of one form, by a piece of the stored text that no answer can imitate, because quotes inside answers are escaped. */
const OF_FORM = "plugin = 'forms' AND kind = 'entry' AND data LIKE ? ESCAPE '!'";
const markOf = (slug: string): string => `%"slug":"${slug.replace(/[%_!]/g, '!$&')}"%`;

const senderOf = (form: Form, values: Answer[]): string | undefined =>
  values.find((item) => EMAIL.test(item.value) && form.inputs.some((input) => input.type === 'email' && input.label === item.label))?.value;
/** An entry as the protection against spam reads it. */
const said = ({ values }: Entry): { author: string; email: string; text: string } => ({
  author: '',
  email: values.find((item) => EMAIL.test(item.value))?.value ?? '',
  text: values
    .filter((item) => !item.consent && !item.file)
    .map((item) => item.value)
    .join('\n'),
});
const FAILED = 'Nie udało się wysłać. Sprawdź pola i spróbuj ponownie.';
/** Attachments lie among the uploads, so backups hold them, but no address leads there: only files of the library are served. */
const attachments = (): string => dataDir('uploads', 'private', 'forms');
/** A sheet that opens in Excel and Calc as it is. A cell never starts a formula, because the answers come from strangers. */
export function toCsv(rows: { at: string; values: Answer[] }[]): string {
  const labels = [...new Set(rows.flatMap((row) => row.values.map((item) => item.label)))];
  const cell = (value: string): string =>
    `"${(/^[=+\-@\t\r]/.test(value) && !/^[+-]?[\d\s.,()-]+$/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;
  return `\ufeff${[
    [t('Data'), ...labels],
    ...rows.map((row) => [
      formatDate(row.at, { dateStyle: 'short', timeStyle: 'short' }),
      ...labels.map((label) =>
        row.values
          .filter((item) => item.label === label)
          .map((item) => item.value)
          .join(', '),
      ),
    ]),
  ]
    .map((line) => line.map(cell).join(','))
    .join('\r\n')}\r\n`;
}

export default {
  slug: 'forms',
  name: 'Formularze',
  version: '2.3.0',
  author: 'Beziworld Custom Development',
  description:
    'Formularze składane z pól, w krokach, z załącznikami i wyceną. Zgłoszenia ze stanem i notatką, powiadomienia e-mail i ochrona przed spamem.',
  needs: { mail: true, schedule: true, files: true },
  tables: { steps: { columns: { slug: 'text', day: 'text', step: 'int', people: 'int' }, index: ['day'] } },
  settings: [
    {
      title: 'Formularze',
      help: 'Formularz wstawisz blokiem „Formularz” albo kodem [formularz id="kontakt"].',
      fields: [
        {
          name: 'forms',
          label: 'Formularze',
          type: 'repeater',
          button: 'Dodaj formularz',
          get default() {
            return [contact()];
          },
          fields: [
            { name: 'title', label: 'Nazwa', type: 'text', required: true },
            { name: 'slug', label: 'Identyfikator', type: 'text', help: 'Puste: utworzymy z nazwy.' },
            { name: 'recipient', label: 'Powiadomienia na adres', type: 'email', help: 'Puste: adres administracyjny.' },
            {
              name: 'button',
              label: 'Tekst przycisku',
              type: 'text',
              get default() {
                return t('Wyślij');
              },
            },
            {
              name: 'routes',
              label: 'Inni odbiorcy zależnie od odpowiedzi',
              type: 'repeater',
              button: 'Dodaj odbiorcę',
              fields: [
                { name: 'field', label: 'Pole', type: 'text', required: true, help: 'Etykieta pola.' },
                { name: 'value', label: 'Odpowiedź', type: 'text', required: true },
                { name: 'recipient', label: 'Powiadomienie na adres', type: 'email', required: true },
              ],
            },
            {
              name: 'confirm',
              label: 'Wyślij potwierdzenie osobie, która wypełniła formularz',
              type: 'toggle',
              help: 'Na adres z pierwszego pola E-mail.',
            },
            {
              name: 'confirm_text',
              label: 'Treść potwierdzenia',
              type: 'textarea',
              when: { field: 'confirm', is: ['1'] },
              help: 'Puste: komunikat po wysłaniu.',
            },
            {
              name: 'quiet',
              label: 'Kontakt poufny',
              type: 'toggle',
              help: 'E-mail powie tylko, że przyszło zgłoszenie. Treść zobaczysz wyłącznie w panelu i nie przekażemy jej innym usługom.',
            },
            {
              name: 'save',
              label: 'Pozwól zapisać zaczęty formularz',
              type: 'toggle',
              help: 'Osoba dostanie link, pod którym dokończy go w ciągu 30 dni. Zgód, podpisów i załączników nie zapisujemy.',
            },
            {
              name: 'thanks',
              label: 'Komunikat po wysłaniu',
              type: 'textarea',
              get default() {
                return t(THANKS);
              },
            },
            {
              name: 'after',
              label: 'Strona po wysłaniu',
              type: 'post',
              postType: 'page',
              help: 'Zamiast komunikatu. Puste: komunikat pod formularzem.',
            },
            {
              name: 'limit',
              label: 'Najwięcej zgłoszeń',
              type: 'number',
              min: 1,
              max: 100000,
              help: 'Potem formularz się zamknie. Puste: bez limitu.',
            },
            { name: 'closes', label: 'Przyjmuj zgłoszenia do dnia', type: 'date', help: 'Włącznie. Puste: bez terminu.' },
            {
              name: 'closed_text',
              label: 'Tekst zamkniętego formularza',
              type: 'textarea',
              help: 'Puste: „Ten formularz nie przyjmuje już zgłoszeń.”',
            },
            {
              name: 'prefill',
              label: 'Wypełniaj pola z adresu strony',
              type: 'toggle',
              help: 'Link do strony z dopiskiem ?temat=Wycena wpisze odpowiedź w pole Temat. Zgód nie zaznaczamy.',
            },
            {
              name: 'keep',
              label: 'Usuwaj zgłoszenia tego formularza po (dni)',
              type: 'number',
              min: 1,
              max: 3650,
              help: 'Puste: tak jak pozostałe.',
            },
            {
              name: 'entry_type',
              label: 'Utwórz z wysłanego formularza treść typu',
              type: 'select',
              get options() {
                return Object.fromEntries(contentTypes().map((type) => [type.name, type.label]));
              },
              help: 'Odpowiedzi trafią do pól o tej samej nazwie. Zgłoszenie i tak zostanie na liście.',
            },
            {
              name: 'entry_status',
              label: 'Status tej treści',
              type: 'select',
              required: true,
              default: 'pending',
              options: { pending: 'Czeka na przegląd', draft: 'Szkic', publish: 'Od razu na stronie' },
              get when() {
                return { field: 'entry_type', is: TYPES() };
              },
            },
            {
              name: 'entry_map',
              label: 'Inne miejsca odpowiedzi',
              type: 'repeater',
              button: 'Dodaj',
              help: 'Gdy nazwa pola formularza różni się od nazwy pola treści.',
              get when() {
                return { field: 'entry_type', is: TYPES() };
              },
              fields: [
                { name: 'field', label: 'Pole formularza', type: 'text', required: true, help: 'Etykieta pola.' },
                {
                  name: 'target',
                  label: 'Miejsce w treści',
                  type: 'text',
                  required: true,
                  placeholder: 'title',
                  help: 'title, content, excerpt, image albo nazwa techniczna pola lub taksonomii.',
                },
              ],
            },
            {
              name: 'entry_tell',
              label: 'Napisz do nadawcy, gdy treść będzie na stronie',
              type: 'toggle',
              get when() {
                return { field: 'entry_type', is: TYPES() };
              },
            },
            {
              name: 'inputs',
              label: 'Pola formularza',
              type: 'repeater',
              button: 'Dodaj pole',
              fields: [
                { name: 'label', label: 'Etykieta', type: 'text', required: true },
                {
                  name: 'type',
                  label: 'Rodzaj',
                  type: 'select',
                  required: true,
                  default: 'text',
                  options: {
                    text: 'Krótki tekst',
                    textarea: 'Dłuższy tekst',
                    email: 'E-mail',
                    tel: 'Telefon',
                    number: 'Liczba',
                    date: 'Data',
                    select: 'Lista wyboru',
                    radio: 'Wybór jednej opcji',
                    checkboxes: 'Wybór kilku opcji',
                    checkbox: 'Zgoda (pole do zaznaczenia)',
                    file: 'Załącznik',
                    consent: 'Zgoda',
                    newsletter: 'Zapis na newsletter',
                    signature: 'Podpis odręczny',
                    calc: 'Wynik obliczenia',
                    step: 'Początek kroku',
                  },
                },
                {
                  name: 'required',
                  label: 'Wymagane',
                  type: 'toggle',
                  when: {
                    field: 'type',
                    is: [
                      'text',
                      'textarea',
                      'email',
                      'tel',
                      'number',
                      'date',
                      'select',
                      'radio',
                      'checkbox',
                      'checkboxes',
                      'file',
                      'consent',
                      'signature',
                    ],
                  },
                },
                { name: 'hint', label: 'Podpowiedź pod polem', type: 'text', when: { field: 'type', is: HINTED } },
                {
                  name: 'options',
                  label: 'Opcje',
                  type: 'textarea',
                  help: 'Jedna w wierszu. Do obliczeń dopisz liczbę: Duży = 120.',
                  when: { field: 'type', is: ['select', 'radio', 'checkboxes'] },
                },
                {
                  name: 'consent',
                  label: 'Treść zgody',
                  type: 'textarea',
                  help: 'Przy zgłoszeniu zapiszemy dokładnie ten tekst, jego wersję i datę.',
                  when: { field: 'type', is: ['consent', 'newsletter'] },
                },
                {
                  name: 'list',
                  label: 'Lista newslettera',
                  type: 'select',
                  get options() {
                    return option<Record<string, string>>('newsletter_lists', {});
                  },
                  help: 'Osoba potwierdzi zapis linkiem z wiadomości. Pole widać, gdy działa wtyczka Newsletter. Puste: pierwsza lista.',
                  when: { field: 'type', is: ['newsletter'] },
                },
                {
                  name: 'max_mb',
                  label: 'Największy plik (MB)',
                  type: 'number',
                  default: 5,
                  min: 1,
                  max: 25,
                  when: { field: 'type', is: ['file'] },
                },
                {
                  name: 'formula',
                  label: 'Wzór obliczenia',
                  type: 'text',
                  placeholder: 'round(metry * stawka; 2)',
                  help: 'Nazwy pól, liczby, + - * / i nawiasy, także min(a; b), max(a; b) i round(a; miejsca). Nazwa powstaje z etykiety: „Liczba okien” to liczba_okien.',
                  when: { field: 'type', is: ['calc'] },
                },
                { name: 'unit', label: 'Jednostka', type: 'text', placeholder: 'zł', when: { field: 'type', is: ['calc'] } },
                {
                  name: 'show_if',
                  label: 'Pokaż zależnie od pola',
                  type: 'text',
                  help: 'Etykieta wcześniejszego pola. Puste: pokazuj zawsze.',
                },
                {
                  name: 'show_value',
                  label: 'Gdy odpowiedź to',
                  type: 'textarea',
                  help: 'Każda możliwa odpowiedź w osobnym wierszu. Puste: jakakolwiek.',
                },
              ],
            },
          ],
        },
        { name: 'keep_days', label: 'Usuwaj zgłoszenia po (dni)', type: 'number', default: 365, min: 1, max: 3650 },
      ],
    },
  ],
  register(api) {
    const forms = (): Form[] =>
      (pluginSettings('forms').forms as Form[]).map((form) => ({
        ...form,
        slug: slugify(form.slug || form.title),
        // Without the newsletter there is nobody to take a sign-up, so nobody is asked about it.
        inputs: (form.inputs ?? []).filter((input) => input.type !== 'newsletter' || isActive('newsletter')),
      }));
    const find = (slug: string): Form | undefined => forms().find((form) => form.slug === slug);
    const tell = (text: string, values?: Record<string, string>): string => t(text, values, mainLanguage());
    const say = (text: string): string => escapeHtml(t(text));
    api.addStrings(() =>
      forms().flatMap((form) => [
        form.button,
        form.thanks,
        form.confirm_text ?? '',
        form.closed_text ?? '',
        ...form.inputs.flatMap((input) => [
          input.label,
          input.hint ?? '',
          input.consent ?? '',
          ...choices(input).map((item) => item.label),
        ]),
      ]),
    );

    /** The moment the counting of entries began again. */
    const countedFrom = async (slug: string): Promise<string> =>
      (await api.records.list('reset', { ref: slug, perPage: 1 }))[0]?.created_at ?? '';
    /** Entries that take a place, those removed because of their age included. */
    const taken = async (slug: string): Promise<number> => {
      const from = await countedFrom(slug);
      const [row] = await all<{ number: number }>(
        `SELECT COUNT(*) AS number FROM {plugin_records} WHERE ${OF_FORM} AND created_at >= ?`,
        markOf(slug),
        from,
      );
      const gone = await api.records.list<{ count: number }>('gone', { ref: slug, ...(from ? { since: from } : {}), perPage: 200 });
      return Number(row.number) + gone.reduce((sum, item) => sum + item.data.count, 0);
    };
    const isClosed = async (form: Form): Promise<boolean> =>
      Boolean(form.closes && form.closes < today()) || Boolean(form.limit && (await taken(form.slug)) >= form.limit);
    /** Kept pages show a form that has just been closed or opened again, so they are made anew. */
    const refresh = async (slug: string | undefined): Promise<void> => {
      if (find(slug ?? '')?.limit) await touchContent();
    };

    const render = async (slug: string): Promise<string> => {
      const form = find(slug);
      if (!form) return '';
      const id = `form-${form.slug}`;
      if (await isClosed(form))
        return `<div class="pressa-form form-closed" id="${id}"><p>${say(form.closed_text || CLOSED).replace(/\n/g, '<br>')}</p></div>`;
      const inputs = form.inputs.map((input, index) => {
        // A browser without scripts cannot know whether a dependent field applies, so there only the server asks for it.
        const needed = input.required ? (input.show_if ? ' data-required' : ' required') : '';
        const texts = [
          input.hint && HINTED.includes(input.type) && 'hint',
          input.type === 'file' && 'help',
          ['consent', 'newsletter'].includes(input.type) && input.consent && 'text',
        ].filter(Boolean);
        const about = texts.length ? ` aria-describedby="${texts.map((text) => `${id}-${index}-${text}`).join(' ')}"` : '';
        const hint = texts.includes('hint') ? `<small id="${id}-${index}-hint">${say(input.hint!)}</small>` : '';
        const attributes = `id="${id}-${index}" name="f${index}"${needed}${about}`;
        const label = `${say(input.label)}${input.required || input.type === 'calc' ? '' : ` <small>(${say('opcjonalnie')})</small>`}`;
        const mark = `data-input="${index}"`;
        if (input.type === 'checkbox')
          return `<div class="form-check" ${mark}><input type="checkbox" value="Tak" ${attributes}><label for="${id}-${index}">${label}</label>${hint}</div>`;
        if (input.type === 'consent' || input.type === 'newsletter')
          return `<div class="form-check" ${mark}><input type="checkbox" value="Tak" ${attributes}><label for="${id}-${index}">${label}</label>${input.consent ? `<small id="${id}-${index}-text">${say(input.consent).replace(/\n/g, '<br>')}</small>` : ''}</div>`;
        if (input.type === 'checkboxes' || input.type === 'radio') {
          const kind = input.type === 'radio' ? 'radio' : 'checkbox';
          return `<fieldset class="form-choices" ${mark}${about}><legend>${label}</legend>${hint}${choices(input)
            .map(
              (item, at) =>
                `<p class="form-check"><input type="${kind}" id="${id}-${index}-${at}" name="f${index}" value="${escapeHtml(item.label)}"${kind === 'radio' ? needed : ''}><label for="${id}-${index}-${at}">${say(item.label)}</label></p>`,
            )
            .join('')}</fieldset>`;
        }
        if (input.type === 'calc')
          return `<div class="form-field form-sum" ${mark}><span id="${id}-${index}">${say(input.label)}</span> <output aria-labelledby="${id}-${index}">${say('Policzymy po wysłaniu.')}</output></div>`;
        if (input.type === 'signature')
          return `<div class="form-field form-signature" ${mark}><label for="${id}-${index}">${label}</label><input type="text" maxlength="150" autocomplete="name" placeholder="${say('Imię i nazwisko')}" ${attributes}><input type="hidden" name="f${index}-drawn">${hint}</div>`;
        const control =
          input.type === 'textarea'
            ? `<textarea rows="6" maxlength="10000" ${attributes}></textarea>`
            : input.type === 'select'
              ? `<select ${attributes}><option value="">${say('Wybierz')}</option>${choices(input)
                  .map((item) => `<option value="${escapeHtml(item.label)}">${say(item.label)}</option>`)
                  .join('')}</select>`
              : input.type === 'file'
                ? `<input type="file" accept="${Object.keys(MIME)
                    .map((ending) => `.${ending}`)
                    .join(
                      ',',
                    )}" ${attributes}><small id="${id}-${index}-help">${escapeHtml(t('Najwyżej {size} MB.', { size: input.max_mb || 5 }))}</small>`
                : `<input type="${escapeHtml(input.type)}" maxlength="500" ${attributes}${input.type === 'number' ? ' step="any"' : ''}${input.type === 'email' ? ' autocomplete="email"' : input.type === 'tel' ? ' autocomplete="tel"' : ''}>`;
        return `<div class="form-field" ${mark}><label for="${id}-${index}">${label}</label>${control}${hint}</div>`;
      });
      // Without scripts the steps follow one another, each under its title.
      const steps: { title: string; html: string }[] = [{ title: '', html: '' }];
      form.inputs.forEach((input, index) => {
        if (input.type === 'step') steps.push({ title: t(input.label), html: '' });
        else steps.at(-1)!.html += inputs[index];
      });
      const parts = steps.filter((step) => step.html);
      const body =
        parts.length > 1
          ? parts
              .map(
                (step) =>
                  `<fieldset class="form-step" data-step="${escapeHtml(step.title)}">${step.title ? `<legend>${escapeHtml(step.title)}</legend>` : ''}${step.html}</fieldset>`,
              )
              .join('')
          : parts.map((step) => step.html).join('');
      // The browser learns only what it needs to follow the rules, never who gets the message.
      const setup = {
        inputs: form.inputs.map(({ label, type, key, options, show_if, show_value, formula, unit }) => ({
          label,
          type,
          key,
          options: ['select', 'radio', 'checkboxes'].includes(type) ? options : '',
          show_if,
          show_value,
          formula,
          unit,
        })),
        ...(form.prefill ? { prefill: true } : {}),
        words: {
          next: t('Dalej'),
          back: t('Wstecz'),
          step: t('Krok {page} z {pages}'),
          failed: t(FAILED),
          sign: t('Podpisz się palcem albo myszą (opcjonalnie)'),
          clear: t('Wyczyść podpis'),
          ...(form.save
            ? {
                save: t('Zapisz i dokończ później'),
                saved: t('Zapisane. Pod tym linkiem dokończysz formularz w ciągu 30 dni:'),
                copy: t('Kopiuj'),
                copied: t('Skopiowane'),
                mail: t('Wyślij link na adres'),
                send: t('Wyślij link'),
                loaded: t('Wczytaliśmy zapisane odpowiedzi. Zgody, podpis i załączniki dodaj ponownie.'),
                gone: t('Ten zapis wygasł albo formularz został już wysłany.'),
              }
            : {}),
        },
      };
      return `<form class="pressa-form" id="${id}" method="post" action="/pressa/forms/send"${form.inputs.some((input) => input.type === 'file') ? ' enctype="multipart/form-data"' : ''} data-plugin="forms" data-form="${escapeHtml(JSON.stringify(setup))}"><p class="form-message is-ok" id="${id}-ok" role="status">${say(form.thanks || THANKS)}</p><p class="form-message is-error" id="${id}-error" role="alert">${say(FAILED)}</p>${body}${trapHtml('form')}<input type="hidden" name="form" value="${escapeHtml(form.slug)}"><input type="hidden" name="language" value="${language()}"><button data-send>${say(form.button || 'Wyślij')}</button></form>`;
    };
    api.addShortcode('formularz', ({ id = 'kontakt' }) => render(id));
    api.addBlock({
      name: 'form',
      label: 'Formularz',
      icon: 'form',
      category: 'dynamic',
      description: 'Formularz utworzony w ustawieniach wtyczki.',
      keywords: 'kontakt zapytanie',
      fields: [
        {
          name: 'form',
          label: 'Formularz',
          type: 'select',
          required: true,
          default: 'kontakt',
          get options() {
            return Object.fromEntries(forms().map((form) => [form.slug, form.title]));
          },
        },
      ],
      render: (attributes) => render(attributes.form),
    });

    /** Forms being taken in at this moment. */
    const under = new Map<string, Promise<void>>();
    api.addRoute('send', async ({ request, url, address }) => {
      if (request.method !== 'POST') return new Response(null, { status: 302, headers: { Location: '/' } });
      // Refused before it is read, so nobody fills the memory of the server with one request.
      const most = Math.max(
        1,
        ...forms().map(
          (form) =>
            1 +
            form.inputs.reduce((sum, input) => sum + (input.type === 'file' ? input.max_mb || 5 : input.type === 'signature' ? 0.4 : 0), 0),
        ),
      );
      if (Number(request.headers.get('content-length') ?? 0) > most * 1048576) return errorResponse(413, { request });
      const data = await request.formData();
      const read = (name: string): string => {
        const value = data.get(name);
        return typeof value === 'string' ? value.trim() : '';
      };
      const form = find(read('form'));
      const referer = request.headers.get('referer') ?? '';
      const back =
        URL.canParse(referer) && new URL(referer).host === (request.headers.get('host') ?? url.host)
          ? new URL(referer).pathname + new URL(referer).search
          : '/';
      const script = request.headers.get('accept') === 'application/json';
      const finish = (state: 'ok' | 'error', text?: string): Response =>
        script
          ? Response.json({ state, text: text ?? (state === 'ok' ? undefined : t(FAILED)) })
          : new Response(null, { status: 303, headers: { Location: `${back}#form-${form?.slug ?? ''}-${state}` } });
      const code = isLanguage(read('language')) ? read('language') : mainLanguage();
      if (!form) return finish('error');
      const closed = (): Response => finish('error', t(form.closed_text || CLOSED, {}, code));
      /** Everything went well: the message under the form, or the page chosen for it in the language of the visitor. */
      const thank = async (): Promise<Response> => {
        const page = form.after ? await findPost(Number(form.after)) : undefined;
        const shown = page && ((await translationOf(page, code)) ?? page);
        if (shown?.status !== 'publish') return finish('ok');
        const to = await permalink(shown);
        return script ? Response.json({ state: 'ok', to }) : new Response(null, { status: 303, headers: { Location: to } });
      };
      if (await isClosed(form)) return closed();
      const verdict = judge('form', read);
      // Somebody whose browser fills in fields can be quick, and a page can stay open overnight.
      if (verdict === 'time')
        return finish(
          'error',
          t(
            'Formularz był otwarty bardzo krótko albo bardzo długo. Odczekaj chwilę i wyślij ponownie. Jeśli to nie pomoże, odśwież stronę.',
            {},
            code,
          ),
        );
      const ref = visitorKey('form', address);
      const lately = { ref, since: new Date(Date.now() - 6e5).toISOString() };
      if ((await api.records.count('entry', lately)) + (await api.records.count('held', lately)) >= 5)
        return finish('error', t('Za dużo zgłoszeń naraz. Spróbuj ponownie za kilka minut.', {}, code));
      const given: Values = {};
      const uploads = new Map<number, File>();
      form.inputs.forEach((input, index) => {
        const names = choices(input).map((item) => item.label);
        const file = input.type === 'file' ? data.get(`f${index}`) : null;
        if (file instanceof File && file.size) uploads.set(index, file);
        given[keyOf(input)] ??=
          input.type === 'checkboxes'
            ? names.filter((name) => data.getAll(`f${index}`).includes(name))
            : file instanceof File && file.size
              ? [file.name]
              : [read(`f${index}`).slice(0, input.type === 'textarea' ? 10_000 : 500)];
      });
      // The browser only suggests which fields apply; the answer is worked out here again.
      const shown = visible(form.inputs, given);
      const sums = numbers(form.inputs, given, shown);
      const values: Answer[] = [];
      for (const [index, input] of form.inputs.entries()) {
        if (!shown[index] || input.type === 'step') continue;
        const named = { label: t(input.label, {}, code), size: input.max_mb || 5 };
        if (input.type === 'calc') {
          values.push({ label: input.label, value: sumText(sums[keyOf(input)], input.unit, mainLanguage()) });
          continue;
        }
        const file = uploads.get(index);
        const value =
          input.type === 'file'
            ? (file?.name ?? '').replace(/[\\/\x00-\x1f]/g, '_').slice(-150)
            : input.type === 'checkboxes'
              ? choices(input)
                  .map((item) => item.label)
                  .filter((name) => data.getAll(`f${index}`).includes(name))
                  .join(', ')
              : read(`f${index}`).slice(0, input.type === 'textarea' ? 10_000 : 500);
        if (!value && input.required) return finish('error', t('Uzupełnij pole „{label}”.', named, code));
        if (
          value &&
          ((input.type === 'email' && !EMAIL.test(value)) ||
            (['select', 'radio'].includes(input.type) && !choices(input).some((item) => item.label === value)) ||
            (input.type === 'number' && !Number.isFinite(Number(value.replace(',', '.')))))
        )
          return finish('error', t('Popraw pole „{label}”.', named, code));
        if (file) {
          if (file.size > (input.max_mb || 5) * 1048576)
            return finish('error', t('Plik w polu „{label}” jest za duży. Najwyżej {size} MB.', named, code));
          if (!MIME[path.extname(value).slice(1).toLowerCase()])
            return finish('error', t('Pliku tego rodzaju nie przyjmujemy w polu „{label}”.', named, code));
        }
        const drawn = input.type === 'signature' && value ? read(`f${index}-drawn`) : '';
        if (drawn) {
          const picture =
            drawn.length <= DRAWING_LIMIT && drawn.startsWith(DRAWING)
              ? Buffer.from(drawn.slice(DRAWING.length), 'base64')
              : Buffer.alloc(0);
          if (!picture.subarray(0, 8).equals(PNG)) return finish('error', t('Popraw pole „{label}”.', named, code));
          uploads.set(index, new File([new Uint8Array(picture)], 'signature.png'));
        }
        const text = ['consent', 'newsletter'].includes(input.type) && value ? t(input.consent || input.label, {}, code) : '';
        values.push({
          label: input.label,
          value,
          ...(text ? { consent: text, version: createHash('sha256').update(text).digest('hex').slice(0, 8) } : {}),
        });
        if (file) uploads.set(index, file);
      }
      // The same answers from the same place within ten minutes are one form sent twice.
      const print = createHash('sha256')
        .update(
          JSON.stringify([
            form.slug,
            values.map((item) => [item.label, item.value]),
            [...uploads].map(([index, file]) => [index, file.size]),
          ]),
        )
        .digest('hex')
        .slice(0, 24);
      const twin = `${ref}:${print}`;
      while (under.has(twin)) await under.get(twin);
      let done = (): void => undefined;
      under.set(
        twin,
        new Promise<void>((resolve) => {
          done = resolve;
        }),
      );
      try {
        const recent = [
          ...(await api.records.list<Entry>('entry', { ...lately, perPage: 10 })),
          ...(await api.records.list<Entry>('held', { ...lately, perPage: 10 })),
        ];
        if (recent.some((row) => row.data.print === print)) return thank();
        const opinion = await examine({
          purpose: 'form',
          read,
          address,
          agent: request.headers.get('user-agent') ?? '',
          ...said({ form: form.title, values }),
        });
        const held = opinion.state === 'hold';
        // Beyond what is kept in a day, a program only learns that everything went well.
        if (held && !(await hasRoom())) return thank();
        // Files are written only once the whole form is right.
        let place = 0;
        for (const [index, input] of form.inputs.entries()) {
          if (!shown[index] || input.type === 'step') continue;
          const answer = values[place++];
          const file = uploads.get(index);
          // Programs could fill the disk with files, so what fell into the trap keeps only their names.
          if (!file || !['file', 'signature'].includes(input.type) || opinion.reasons.includes('trap')) continue;
          if (input.type === 'signature') answer.signature = true;
          answer.file = `${randomBytes(16).toString('hex')}${path.extname(input.type === 'signature' ? file.name : answer.value).toLowerCase()}`;
          writeWholeSync(path.join(attachments(), answer.file), Buffer.from(await file.arrayBuffer()), 0o600);
        }
        const chosen = (form.routes ?? [])
          .filter((route) => {
            const index = form.inputs.findIndex((input) => keyOf(input) === nameOf(route.field));
            return (
              index >= 0 &&
              shown[index] &&
              (given[keyOf(form.inputs[index])] ?? []).some((value) => value.toLowerCase() === route.value.trim().toLowerCase())
            );
          })
          .map((route) => route.recipient)
          .filter(Boolean);
        const to = chosen.length ? chosen : [form.recipient || option('admin_email')];
        const entry: Entry = {
          form: form.title,
          slug: form.slug,
          values,
          print,
          ...(back === '/' ? {} : { page: back.split('?')[0].slice(0, 300) }),
        };
        if (held) {
          const id = await api.records.add('held', { ...entry, held: opinion.reasons, to, code } satisfies Entry, ref);
          await noteHeld(`form:${id}`, opinion.reasons);
        } else {
          const id = await api.records.add('entry', entry, ref);
          if (form.limit) {
            // Two people can take the last place in the same moment, also in two processes; the later of them hears that it is gone.
            const before = await taken(form.slug);
            const [after] = await all<{ number: number }>(
              `SELECT COUNT(*) AS number FROM {plugin_records} WHERE ${OF_FORM} AND id > ?`,
              markOf(form.slug),
              id,
            );
            if (before - Number(after.number) > form.limit) {
              await drop([id]);
              return closed();
            }
            if (before >= form.limit) await touchContent();
          }
          const made = await publishEntry(form, entry);
          if (made.made || made.problem) {
            Object.assign(entry, made);
            await run("UPDATE {plugin_records} SET data = ? WHERE id = ? AND plugin = 'forms'", JSON.stringify(entry), id);
          }
          await countStep(form.slug, SENT);
          if (!form.quiet) await tellOthers(form, entry);
          await joinLetters(form, entry, code);
          announce(form, { ...entry, to, code });
        }
        if (TOKEN.test(read('draft'))) await dropDraft(read('draft'));
        return thank();
      } finally {
        under.delete(twin);
        done();
      }
    });
    /** Passes an entry on to other plugins and systems. */
    const tellOthers = (form: Form, { values, page }: Entry): Promise<void> =>
      api.doAction('forms:sent', form.title, { values, sender: senderOf(form, values), slug: form.slug, page });
    /** Passes on the wish to get the newsletter. The person confirms it by a link in a message, as everywhere else. */
    const joinLetters = async (form: Form, { values, page }: Entry, code = mainLanguage()): Promise<void> => {
      const email = senderOf(form, values);
      if (!email) return;
      const name = form.inputs.find((input) => input.type === 'text' && /(^|_)(imie|name|vorname|nazwisko|nachname)/.test(keyOf(input)));
      for (const input of form.inputs.filter((item) => item.type === 'newsletter')) {
        const consent = values.find((item) => item.label === input.label && item.value && item.consent)?.consent;
        if (consent)
          await api.doAction('newsletter:wish', {
            email,
            name: values.find((item) => item.label === name?.label)?.value ?? '',
            list: Number(input.list) || 0,
            language: code,
            source: page ?? '/',
            consent,
          });
      }
    };
    /** Tells the right people about an entry, and its sender that it has come. */
    const announce = (form: Form, { values, page, to = [], code = mainLanguage() }: Entry): void => {
      const sender = senderOf(form, values);
      const files = form.quiet ? 0 : values.filter((item) => item.file).length;
      const html = `<p>${escapeHtml(tell('Nowe zgłoszenie z formularza „{title}”.', { title: form.title }))}${page ? ` <a href="${escapeHtml(siteUrl(page))}">${escapeHtml(page)}</a>` : ''}</p>${form.quiet ? `<p><a href="${siteUrl('/admin/x/forms/entries')}">${escapeHtml(tell('Treść jest w panelu.'))}</a></p>` : ''}${(form.quiet ? [] : values).map((item) => `<p><strong>${escapeHtml(item.label)}</strong><br>${escapeHtml(item.value || '-').replace(/\n/g, '<br>')}</p>`).join('')}${files ? `<p>${escapeHtml(tell('Załączniki pobierzesz w panelu:'))} <a href="${siteUrl('/admin/x/forms/entries')}">${siteUrl('/admin/x/forms/entries')}</a></p>` : ''}`;
      const deliver = (message: Parameters<typeof sendMail>[0]): void =>
        void sendMail(message).catch((error) => console.error('[forms]', error.message));
      for (const address of new Set(to))
        if (address)
          deliver({
            to: address,
            subject: tell('{title}: nowe zgłoszenie', { title: form.title }),
            replyTo: (!form.quiet && sender) || undefined,
            html,
          });
      // The answers are left out, so nobody can use the form to send own words to a stranger.
      if (form.confirm && sender)
        deliver({
          to: sender,
          subject: t('Mamy Twoje zgłoszenie: {site}', { site: option('site_title') }, code),
          html: `<p>${escapeHtml(t(form.confirm_text || form.thanks || THANKS, {}, code)).replace(/\n/g, '<br>')}</p>`,
        });
    };
    /** The message is kept whatever happens here, so nothing a person has sent is lost. */
    const publishEntry = async (form: Form, { values }: Entry): Promise<Pick<Entry, 'made' | 'problem'>> => {
      if (!form.entry_type) return {};
      try {
        const post = await makeEntry(form, values, senderOf(form, values), form.title);
        return post ? { made: post.id } : {};
      } catch (error) {
        console.error('[forms]', (error as Error).message);
        return { problem: (error as Error).message.slice(0, 300) };
      }
    };
    api.addAction('post.published', async (post) => {
      const sender = String((await meta(post.id))[SENDER] ?? '');
      if (!EMAIL.test(sender)) return;
      const code = post.language || mainLanguage();
      await savePost({ meta: { [SENDER]: '' } }, post.id);
      await sendMail({
        to: sender,
        subject: t('Twoje zgłoszenie jest na stronie: {title}', { title: post.title }, code),
        html: `<p>${escapeHtml(t('Dziękujemy. Możesz je zobaczyć tutaj:', {}, code))} <a href="${escapeHtml(siteUrl(await permalink(post)))}">${escapeHtml(post.title)}</a></p>`,
      });
    });
    const findDraft = async (token: string) =>
      TOKEN.test(token)
        ? (
            await api.records.list<Draft>('draft', {
              ref: hashOf(token),
              since: new Date(Date.now() - DRAFT_DAYS * 864e5).toISOString(),
              perPage: 1,
            })
          )[0]
        : undefined;
    const dropDraft = async (token: string): Promise<void> => {
      const draft = await findDraft(token);
      if (draft) await api.records.remove(draft.id);
    };
    api.addRoute('draft', async ({ request, url, address }) => {
      if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      if (Number(request.headers.get('content-length') ?? 0) > 1048576) return errorResponse(413, { request });
      const data = await request.formData();
      const read = (name: string): string => {
        const value = data.get(name);
        return typeof value === 'string' ? value.trim() : '';
      };
      const answer = (body: Record<string, unknown>): Response => Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
      const code = isLanguage(read('language')) ? read('language') : mainLanguage();
      const form = find(read('form'));
      if (!form?.save) return answer({ state: 'error', text: t(FAILED, {}, code) });
      if (await isClosed(form)) return answer({ state: 'error', text: t(form.closed_text || CLOSED, {}, code) });
      const known = await findDraft(read('draft'));
      if (read('step') === 'read')
        return known?.data.slug === form.slug ? answer({ state: 'ok', values: known.data.values }) : answer({ state: 'error' });
      // Every link and every message counts, so nobody can fill the database or write to strangers without end.
      const ref = visitorKey('draft', address);
      const count = await api.records.count('link', { ref, since: new Date(Date.now() - 6e5).toISOString() });
      if (count >= 10 || judge('form', read) === 'bot')
        return answer({ state: 'error', text: t('Za dużo zgłoszeń naraz. Spróbuj ponownie za kilka minut.', {}, code) });
      if (read('step') === 'mail') {
        const to = read('to');
        const referer = request.headers.get('referer') ?? '';
        if (!known || !EMAIL.test(to) || !URL.canParse(referer) || new URL(referer).host !== (request.headers.get('host') ?? url.host))
          return answer({ state: 'error', text: t('Podaj poprawny adres e-mail.', {}, code) });
        await api.records.add('link', {}, ref);
        const link = new URL(`${new URL(referer).pathname}#form-${form.slug}-draft-${read('draft')}`, siteUrl('/')).href;
        try {
          await sendMail({
            to,
            private: true,
            subject: t('Dokończ formularz: {site}', { site: option('site_title') }, code),
            html: `<p>${escapeHtml(t('Pod tym linkiem czekają zapisane odpowiedzi. Kto go ma, zobaczy je, więc nie przekazuj go dalej.', {}, code))}</p><p><a href="${escapeHtml(link)}">${escapeHtml(t('Dokończ formularz', {}, code))}</a></p>`,
          });
        } catch (error) {
          console.error('[forms]', (error as Error).message);
          return answer({ state: 'error', text: t('Nie udało się wysłać wiadomości. Skopiuj link.', {}, code) });
        }
        return answer({ state: 'ok', text: t('Wysłane na {to}.', { to }, code) });
      }
      const values: Values = {};
      form.inputs.forEach((input, index) => {
        if (!FRESH.includes(input.type))
          values[keyOf(input)] ??= data
            .getAll(`f${index}`)
            .filter((value) => typeof value === 'string')
            .slice(0, 100)
            .map((value) => String(value).slice(0, input.type === 'textarea' ? 10_000 : 500));
      });
      const token = known ? read('draft') : randomBytes(24).toString('hex');
      if (known) await api.records.remove(known.id);
      else await api.records.add('link', {}, ref);
      await api.records.add('draft', { slug: form.slug, form: form.title, values } satisfies Draft, hashOf(token));
      return answer({ state: 'ok', token });
    });
    /** Counts how far people get. Nothing about the person is kept, only one more on that day. */
    api.addRoute('step', async ({ request, address }) => {
      if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      if (Number(request.headers.get('content-length') ?? 0) > 2000) return errorResponse(413, { request });
      const data = await request.formData().catch(() => new FormData());
      const form = find(String(data.get('form') ?? ''));
      const step = Number(data.get('step'));
      const steps = form ? Math.max(1, stepTitles(form).length) : 0;
      if (form && Number.isInteger(step) && step >= 0 && step < steps && !botOf(request.headers))
        await countStep(form.slug, step, visitorKey('step', address));
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    });
    api.addRoute('file', async ({ request, url, user }) => {
      if (!can(user, 'view_entries')) return errorResponse(403, { request });
      const [row] = await all<{ data: string }>(
        "SELECT data FROM {plugin_records} WHERE plugin = 'forms' AND kind IN ('entry', 'held') AND id = ?",
        Number(url.searchParams.get('entry')) || 0,
      );
      const answer = json<Entry | null>(row?.data, null)?.values.find((item) => item.file && item.file === url.searchParams.get('name'));
      if (!answer?.file) return errorResponse(404, { request });
      const shown = answer.signature && url.searchParams.has('view');
      return new Response(Readable.toWeb(createReadStream(path.join(attachments(), path.basename(answer.file)))) as ReadableStream, {
        headers: {
          'Content-Type': shown ? 'image/png' : 'application/octet-stream',
          'Content-Disposition': `${shown ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(answer.signature ? `${answer.value}.png` : answer.value)}`,
          'Cache-Control': 'private, no-store',
        },
      });
    });
    api.addRoute('export', async ({ request, url, user, sure }) => {
      if (!can(user, 'view_entries')) return errorResponse(403, { request });
      if (!sure)
        return new Response(null, {
          status: 302,
          headers: { Location: sureAddress(url.pathname + url.search), 'Cache-Control': 'private, no-store' },
        });
      const title = url.searchParams.get('form') ?? '';
      const rows = (
        await all<{ data: string; created_at: string }>(
          "SELECT data, created_at FROM {plugin_records} WHERE plugin = 'forms' AND kind = 'entry' ORDER BY id",
        )
      )
        .map((row) => ({ at: row.created_at, ...json<Entry>(row.data, { form: '', values: [] }) }))
        .filter((row) => row.form === title)
        .map((row) => ({
          at: row.at,
          values: [
            ...row.values,
            { label: t('Stan'), value: STATES[row.state ?? 'new'] },
            ...(row.note ? [{ label: t('Notatka'), value: row.note }] : []),
          ],
        }));
      return new Response(toCsv(rows), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${slugify(title) || 'form'}.csv"`,
          'Cache-Control': 'private, no-store',
        },
      });
    });
    const take = async (id: number, kind: 'entry' | 'held'): Promise<{ id: number; data: Entry }> => {
      const [row] = await all<{ data: string }>(
        "SELECT data FROM {plugin_records} WHERE plugin = 'forms' AND kind = ? AND id = ?",
        kind,
        id,
      );
      if (!row) throw new Error('Nie ma już tego zgłoszenia.');
      return { id, data: json<Entry>(row.data, { form: '', values: [] }) };
    };
    const forget = (entry: Entry | null): void => {
      for (const item of entry?.values ?? []) if (item.file) rmSync(path.join(attachments(), path.basename(item.file)), { force: true });
    };
    const drop = async (ids: number[]): Promise<void> => {
      for (const id of ids) {
        const [row] = await all<{ data: string }>(
          "SELECT data FROM {plugin_records} WHERE plugin = 'forms' AND kind IN ('entry', 'held') AND id = ?",
          id,
        );
        forget(json<Entry | null>(row?.data, null));
        await api.records.remove(id);
      }
    };
    const ofPerson = async (email: string) => {
      const found = [];
      for (const kind of ['entry', 'held'])
        for (let page = 1, more = true; more; page++) {
          const list = await api.records.list<Entry>(kind, { page, perPage: 200 });
          found.push(...list.filter((entry) => entry.data.values.some((item) => item.value.toLowerCase() === email)));
          more = list.length === 200;
        }
      return found;
    };
    const draftsOf = async (email: string) =>
      (
        await all<{ id: number; data: string; created_at: string }>(
          "SELECT id, data, created_at FROM {plugin_records} WHERE plugin = 'forms' AND kind = 'draft'",
        )
      )
        .map((row) => ({ id: Number(row.id), created_at: row.created_at, ...json<Draft>(row.data, { slug: '', form: '', values: {} }) }))
        .filter((draft) =>
          Object.values(draft.values)
            .flat()
            .some((value) => value.toLowerCase() === email),
        );
    api.addFilter('personal.export', async (data, email) => ({
      ...data,
      started_forms: (await draftsOf(email)).map(({ form, values, created_at }) => ({ form, values, created_at })),
      forms: (await ofPerson(email)).map((entry) => ({ ...entry.data, created_at: entry.created_at })),
    }));
    api.addAction('personal.erase', async (email, removed) => {
      const list = await ofPerson(email);
      await drop(list.map((entry) => entry.id));
      const drafts = await draftsOf(email);
      for (const draft of drafts) await api.records.remove(draft.id);
      removed(list.length + drafts.length + (await forgetSender(email)));
    });
    api.addCapability({ name: 'view_entries', label: 'Zgłoszenia z formularzy' });
    api
      .schedule('prune', 'Usuwanie starych zgłoszeń', async () => {
        await api.records.prune('link', new Date(Date.now() - 864e5).toISOString());
        await api.records.prune('draft', new Date(Date.now() - DRAFT_DAYS * 864e5).toISOString());
        await pruneSteps();
        const own = forms().filter((form) => form.keep || form.limit);
        const before = (days: number): string => new Date(Date.now() - days * 864e5).toISOString();
        const old = async (days: number, where = '', ...values: string[]): Promise<number[]> =>
          (
            await all<{ id: number }>(
              `SELECT id FROM {plugin_records} WHERE plugin = 'forms' AND kind = 'entry' AND created_at < ?${where}`,
              before(days),
              ...values,
            )
          ).map((row) => Number(row.id));
        for (const form of own) {
          const ids = await old(form.keep || api.settings().keep_days, " AND data LIKE ? ESCAPE '!'", markOf(form.slug));
          if (!ids.length) continue;
          // A place that was taken stays taken when the entry is removed because of its age.
          const held = form.limit ? await taken(form.slug) : 0;
          await drop(ids);
          const count = held && held - (await taken(form.slug));
          if (!count) continue;
          const from = await countedFrom(form.slug);
          const earlier = await api.records.list<{ count: number }>('gone', {
            ref: form.slug,
            ...(from ? { since: from } : {}),
            perPage: 200,
          });
          await api.records.add('gone', { count: count + earlier.reduce((sum, item) => sum + item.data.count, 0) }, form.slug);
          for (const item of earlier) await api.records.remove(item.id);
        }
        await drop(
          await old(
            api.settings().keep_days,
            own.map(() => " AND data NOT LIKE ? ESCAPE '!'").join(''),
            ...own.map((form) => markOf(form.slug)),
          ),
        );
        await drop(
          (
            await all<{ id: number }>(
              "SELECT id FROM {plugin_records} WHERE plugin = 'forms' AND kind = 'held' AND created_at < ?",
              new Date(Date.now() - option('spam_days') * 864e5).toISOString(),
            )
          ).map((row) => Number(row.id)),
        );
      })
      .dailyAt('03:20');
    api
      .schedule('close', 'Zamykanie formularzy po terminie', async () => {
        const over = forms().filter((form) => form.closes && form.closes < today());
        const fresh = [];
        for (const form of over) {
          const ref = `${form.slug}:${form.closes}`.slice(-190);
          if (await api.records.count('closed', { ref })) continue;
          await api.records.add('closed', {}, ref);
          fresh.push(form);
        }
        if (fresh.length) await touchContent();
      })
      .dailyAt('00:01');
    const mark = async (id: number, state: State, note?: string): Promise<void> => {
      const { data } = await take(id, 'entry');
      if (!Object.hasOwn(STATES, state)) throw new Error('Wybierz stan zgłoszenia.');
      await run(
        "UPDATE {plugin_records} SET data = ? WHERE id = ? AND plugin = 'forms' AND kind = 'entry'",
        JSON.stringify({ ...data, state, note: note === undefined ? data.note : note.trim().slice(0, 5000) }),
        id,
      );
    };
    addTools(api, forms, mark);
    const board = inbox(api, forms, taken);
    api.addScreen({
      slug: 'entries',
      label: 'Zgłoszenia',
      icon: 'form',
      capability: 'view_entries',
      group: 'content',
      actions: {
        remove: async (form) => {
          const id = Number(form.get('id'));
          const [row] = await all<{ data: string }>("SELECT data FROM {plugin_records} WHERE plugin = 'forms' AND id = ?", id);
          await drop([id]);
          await refresh(json<Entry | null>(row?.data, null)?.slug);
          return 'Zgłoszenie usunięte.';
        },
        note: async (form) => {
          await mark(Number(form.get('id')), String(form.get('state')) as State, String(form.get('note') ?? ''));
          return 'Zapisane.';
        },
        reset: async (form) => {
          const chosen = find(String(form.get('form') ?? ''));
          if (!chosen?.limit) throw new Error('Ten formularz nie ma limitu.');
          await api.records.add('reset', { at: now() }, chosen.slug);
          await touchContent();
          return 'Liczymy od nowa. Formularz znowu przyjmuje zgłoszenia.';
        },
        spam: async (form) => {
          const entry = await take(Number(form.get('id')), 'entry');
          // What was left alone for a day was accepted, and the filter needs good examples as well.
          for (const row of (await api.records.list<Entry>('entry', { perPage: 30 })).filter(
            (item) => item.id !== entry.id && item.created_at < new Date(Date.now() - 864e5).toISOString(),
          ))
            if (!(await isLearned(`form:${row.id}`))) await learn(`form:${row.id}`, said(row.data), false);
          await learn(`form:${entry.id}`, said(entry.data), true);
          await run("UPDATE {plugin_records} SET kind = 'held' WHERE id = ? AND plugin = 'forms'", entry.id);
          await refresh(entry.data.slug);
          return 'Zgłoszenie jest w zatrzymanych. Filtr zapamięta, jak wygląda.';
        },
        release: async (form) => {
          const entry = await take(Number(form.get('id')), 'held');
          const { held, to, code, ...data } = entry.data;
          await run(
            "UPDATE {plugin_records} SET kind = 'entry', data = ? WHERE id = ? AND plugin = 'forms' AND kind = 'held'",
            JSON.stringify(data),
            entry.id,
          );
          await learn(`form:${entry.id}`, said(data), false);
          const origin = find(data.slug ?? '');
          if (origin && held?.length && !data.made)
            await run(
              "UPDATE {plugin_records} SET data = ? WHERE id = ? AND plugin = 'forms'",
              JSON.stringify({ ...data, ...(await publishEntry(origin, data)) }),
              entry.id,
            );
          // An entry somebody moved here by hand was announced when it came.
          if (origin && held?.length) {
            if (!origin.quiet) await tellOthers(origin, data);
            await joinLetters(origin, data, code);
            announce(origin, { ...data, to, code });
          }
          await refresh(data.slug);
          return 'Zgłoszenie jest na liście, a powiadomienia wysłane.';
        },
      },
      render: ({ params }) => board(params),
    });
  },
} satisfies Plugin;
