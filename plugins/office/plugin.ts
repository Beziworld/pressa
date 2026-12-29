import { labels, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import type { Plugin } from '@/core/plugins';
import { option } from '@/core/options';
import { meta, permalink } from '@/core/posts';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { local } from '../booking/time';
import { around, dayText, entries, facts, isDay, newDay, say, styled } from '../shared/entry';
import { fileLink } from '../papers/plugin';
import { addQuestions, QUESTION_TABLES } from './questions';

const TENDER = 'tender';
const ALERT = 'public_alert';
const TENDERS: Field[] = [
  { name: 'of_number', label: 'Numer sprawy', type: 'text' },
  { name: 'of_kind', label: 'Tryb', type: 'text', placeholder: 'przetarg nieograniczony' },
  { name: 'of_day', label: 'Ogłoszono', type: 'date' },
  { name: 'of_end', label: 'Oferty do dnia', type: 'date', required: true },
  { name: 'of_hour', label: 'do godziny', type: 'time' },
  {
    name: 'of_ask',
    label: 'Pytania do dnia',
    type: 'date',
    help: 'Do tego dnia goście zadają pytania na stronie przetargu. Puste: bez formularza.',
  },
  { name: 'of_open', label: 'Otwarcie ofert', type: 'text' },
  { name: 'of_value', label: 'Szacunkowa wartość', type: 'text' },
  { name: 'of_person', label: 'Osoba do kontaktu', type: 'text' },
  {
    name: 'of_files',
    label: 'Dokumenty',
    type: 'repeater',
    button: 'Dodaj dokument',
    max: 100,
    fields: [
      { name: 'name', label: 'Nazwa', type: 'text', required: true },
      { name: 'file', label: 'Plik', type: 'file', required: true },
      { name: 'day', label: 'Dodano', type: 'date' },
    ],
  },
  {
    name: 'of_result',
    label: 'Rozstrzygnięcie',
    type: 'textarea',
    help: 'Kto wygrał i za ile. Wypełnione pole zmienia stan na rozstrzygnięty.',
  },
  { name: 'of_off', label: 'Unieważniono', type: 'toggle' },
];
const LEVELS: Record<string, string> = labels({ info: 'Informacja', warning: 'Ostrzeżenie', danger: 'Zagrożenie' });
const ALERTS: Field[] = [
  { name: 'of_level', label: 'Rodzaj', type: 'select', required: true, default: 'info', options: LEVELS },
  { name: 'of_from', label: 'Od dnia', type: 'date' },
  { name: 'of_to', label: 'Do dnia', type: 'date', required: true, help: 'Potem komunikat sam zniknie z góry stron.' },
  { name: 'of_top', label: 'Pokaż na górze każdej strony', type: 'toggle', default: true },
];
export type State = 'open' | 'closed' | 'settled' | 'off';
const STATES: Record<State, string> = labels({
  open: 'Przyjmujemy oferty',
  closed: 'Oceniamy oferty',
  settled: 'Rozstrzygnięte',
  off: 'Unieważnione',
});
/** The state follows from dates and fields, so nobody has to remember to change it. */
export function stateOf(values: Record<string, any>, now: string): State {
  if (values.of_off) return 'off';
  if (String(values.of_result ?? '').trim()) return 'settled';
  return isDay(values.of_end) && now > `${values.of_end}T${String(values.of_hour || '23:59').slice(0, 5)}` ? 'closed' : 'open';
}

export default {
  slug: 'office',
  name: 'Urząd i instytucja',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Przetargi z terminami i dokumentami oraz komunikaty na górze stron. Biuletyn prowadzi wtyczka BIP.',
  needs: { schedule: true, mail: true },
  tables: QUESTION_TABLES,
  settings: [
    {
      title: 'Pytania do przetargów',
      fields: [{ name: 'ask_to', label: 'E-mail dla nowych pytań', type: 'email', help: 'Pusty: adres administratora witryny.' }],
    },
  ],
  register(api) {
    const now = (): string => local(Date.now(), option('timezone'));
    api.addType({
      name: TENDER,
      label: t('Przetargi'),
      singular: t('Przetarg'),
      slug: 'przetargi',
      archive: true,
      supports: ['editor', 'excerpt', 'revisions'],
      taxonomies: [],
    });
    api.addType({
      name: ALERT,
      label: t('Komunikaty'),
      singular: t('Komunikat'),
      slug: 'komunikaty',
      archive: true,
      supports: ['editor', 'excerpt', 'revisions'],
      taxonomies: [],
    });
    api.addPostFields('Przetarg', TENDERS, { types: [TENDER] });
    api.addPostFields('Komunikat', ALERTS, { types: [ALERT] });
    styled(
      api,
      '.of-alert{display:flex;gap:12px;align-items:baseline;padding:12px 20px;background:#e8eefc;color:#14182a}.of-alert.is-warning{background:#ffe9b8}.of-alert.is-danger{background:#a51d14;color:#fff}.of-alert a{color:inherit;font-weight:700}',
    );
    newDay(api);
    const questionsPart = addQuestions(
      api,
      TENDER,
      (values) => stateOf(values, now()) === 'open',
      () => now().slice(0, 10),
      meta,
    );
    around(api, TENDER, async (post, values) => ({
      before: `<p><span class="kit-tag">${say(STATES[stateOf(values, now())])}</span></p>${await facts(
        TENDERS.filter((field) => !['of_files', 'of_result', 'of_off'].includes(field.name)),
        values,
      )}`,
      after: `${
        Array.isArray(values.of_files) && values.of_files.length
          ? `<h2>${say('Dokumenty')}</h2><ul class="kit-files">${(
              await Promise.all(
                values.of_files.map(async (row: any) => {
                  const link = await fileLink(row?.file, String(row?.name ?? ''));
                  return link
                    ? `<li>${link}${isDay(row.day) ? `<br><small>${say('dodano {date}', { date: dayText(row.day) })}</small>` : ''}</li>`
                    : '';
                }),
              )
            ).join('')}</ul>`
          : ''
      }${String(values.of_result ?? '').trim() ? `<h2>${say('Rozstrzygnięcie')}</h2><p>${escapeHtml(values.of_result).replace(/\n/g, '<br>')}</p>` : ''}${await questionsPart(post, values)}`,
    }));
    around(api, ALERT, async (_, values) => ({
      before: `<p><span class="kit-tag">${say(LEVELS[values.of_level] ?? LEVELS.info)}</span> ${isDay(values.of_to) ? say('Obowiązuje do {date}', { date: dayText(values.of_to) }) : ''}</p>`,
    }));
    api.addBlock({
      name: 'office-tenders',
      label: 'Przetargi',
      icon: 'board',
      category: 'dynamic',
      description: 'Tabela przetargów ze stanem i terminem.',
      keywords: 'zamówienia publiczne oferty urząd',
      fields: [{ name: 'open', label: 'Tylko trwające', type: 'toggle' }],
      render: async (attributes) => {
        const list = (await entries(TENDER, 1000))
          .map((item) => ({ ...item, state: stateOf(item.values, now()) }))
          .filter((item) => !attributes.open || item.state === 'open')
          .sort((a, b) => String(b.values.of_end ?? '').localeCompare(String(a.values.of_end ?? '')));
        return list.length
          ? `<div class="kit-scroll" tabindex="0" role="region" aria-label="${say('Przetargi')}"><table class="kit-table"><thead><tr><th scope="col">${say('Przetarg')}</th><th scope="col">${say('Oferty do dnia')}</th><th scope="col">${say('Stan')}</th></tr></thead><tbody>${(await Promise.all(list.map(async ({ post, values, state }) => `<tr><td><a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a>${values.of_number ? `<br><small>${escapeHtml(values.of_number)}</small>` : ''}</td><td>${isDay(values.of_end) ? `${escapeHtml(dayText(values.of_end))}${values.of_hour ? `, ${escapeHtml(String(values.of_hour).slice(0, 5))}` : ''}` : ''}</td><td>${say(STATES[state])}</td></tr>`))).join('')}</tbody></table></div>`
          : `<p>${say('Nie ma teraz przetargów.')}</p>`;
      },
    });
    api.addFilter('footer', async (html) => {
      const visit = currentVisit();
      if (!visit) return html;
      const day = now().slice(0, 10);
      const list = (await entries(ALERT, 30))
        .filter(
          ({ values }) =>
            values.of_top !== false &&
            values.of_top !== '' &&
            !(isDay(values.of_from) && values.of_from > day) &&
            isDay(values.of_to) &&
            values.of_to >= day,
        )
        .slice(0, 3);
      if (!list.length) return html;
      const bar = (
        await Promise.all(
          list.map(
            async ({ post, values }) =>
              `<p class="of-alert is-${Object.hasOwn(LEVELS, values.of_level) ? values.of_level : 'info'}"><strong>${say(LEVELS[values.of_level] ?? LEVELS.info)}:</strong> <a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a></p>`,
          ),
        )
      ).join('');
      // Written at the end of the page and moved to its top by the script, so every theme shows it in the same place.
      return `${html}<aside data-plugin="office" aria-label="${say('Komunikaty')}">${bar}</aside>`;
    });
  },
} satisfies Plugin;
