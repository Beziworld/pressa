import { labels, language, t } from '@/core/i18n';
import { all } from '@/core/db';
import { whereFact } from '@/core/facts';
import type { Field } from '@/core/fields';
import { renderBlock } from '@/core/blocks';
import type { Plugin } from '@/core/plugins';
import { option } from '@/core/options';
import { permalink, queryPosts } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml, plain } from '@/core/util';
import { openText } from '@/core/when';
import { toCents } from '../shop/money';
import { around, dayText, describe, facts, isDay, newDay, say, styled, today, withValues } from '../shared/entry';
import { asked, askedPage, choiceField, narrowHtml, pagerHtml, withWords, wordsField, type Condition } from '../shared/find';

const JOB = 'job';
const CONTRACTS: Record<string, string> = labels({
  FULL_TIME: 'Pełny etat',
  PART_TIME: 'Część etatu',
  CONTRACTOR: 'B2B',
  TEMPORARY: 'Zlecenie albo praca czasowa',
  INTERN: 'Staż',
});
const WHERE: Record<string, string> = labels({ site: 'Na miejscu', mixed: 'Częściowo zdalnie', remote: 'Zdalnie' });
const PER: Record<string, string> = labels({ MONTH: 'miesięcznie', HOUR: 'za godzinę', YEAR: 'rocznie' });
const CURRENCIES = ['PLN', 'EUR', 'USD', 'GBP', 'CHF', 'CZK', 'DKK', 'NOK', 'SEK', 'HUF', 'RON', 'UAH', 'CAD', 'AUD'];
const FIELDS: Field[] = [
  { name: 'jb_city', label: 'Miejscowość', type: 'text', required: true },
  {
    name: 'jb_country',
    label: 'Kraj',
    type: 'text',
    default: 'PL',
    pattern: 'AA',
    placeholder: 'PL',
    help: 'Dwuliterowy kod, na przykład PL, DE albo CZ.',
    wrong: 'Wpisz dwuliterowy kod kraju.',
  },
  { name: 'jb_where', label: 'Gdzie praca', type: 'select', required: true, default: 'site', options: WHERE },
  { name: 'jb_contract', label: 'Umowa', type: 'checkbox', options: CONTRACTS },
  { name: 'jb_from', label: 'Płaca brutto od', type: 'text' },
  { name: 'jb_to', label: 'Płaca brutto do', type: 'text' },
  {
    name: 'jb_currency',
    label: 'Waluta',
    type: 'select',
    required: true,
    default: 'PLN',
    options: Object.fromEntries(CURRENCIES.map((code) => [code, code])),
  },
  { name: 'jb_per', label: 'Za okres', type: 'select', required: true, default: 'MONTH', options: PER },
  { name: 'jb_start', label: 'Początek pracy', type: 'text', placeholder: 'od zaraz' },
  {
    name: 'jb_until',
    label: 'Zgłoszenia do dnia',
    type: 'date',
    help: 'Potem formularz zniknie, a ogłoszenie powie, że nabór się skończył.',
  },
  { name: 'jb_stop', label: 'Nabór zakończony', type: 'toggle' },
  {
    name: 'jb_form',
    label: 'Identyfikator formularza',
    type: 'text',
    placeholder: 'rekrutacja',
    help: 'Pusty: formularz z ustawień.',
    inner: true,
  },
];
const fieldOf = (name: string): Field => FIELDS.find((field) => field.name === name)!;
const text = (value: unknown): string => String(value ?? '').trim();
const pay = (values: Record<string, any>): string => {
  const [from, to] = [toCents(values.jb_from), toCents(values.jb_to)].map((cents) => (cents === null ? null : cents / 100));
  if (from === null && to === null) return '';
  const money = new Intl.NumberFormat(language(), {
    style: 'currency',
    currency: currencyOf(values),
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const sum =
    from !== null && to !== null && from !== to ? money.formatRange(Math.min(from, to), Math.max(from, to)) : money.format((from ?? to)!);
  return `${sum.replace(/[\u00a0\u202f]/g, ' ')} ${t(PER[values.jb_per] ?? PER.MONTH)}`;
};
/** Offers written before there was a choice are in Poland and in its currency. */
const currencyOf = (values: Record<string, any>): string => (CURRENCIES.includes(values.jb_currency) ? values.jb_currency : 'PLN');
const countryOf = (values: Record<string, any>): string => {
  const code = text(values.jb_country).toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : 'PL';
};
const countryName = (code: string): string => new Intl.DisplayNames([language()], { type: 'region' }).of(code) ?? code;
/** The town, with the country when it is another than Poland. */
const placeOf = (values: Record<string, any>): string =>
  [text(values.jb_city), countryOf(values) === 'PL' ? '' : countryName(countryOf(values))].filter(Boolean).join(', ');

export default {
  slug: 'jobs',
  name: 'Oferty pracy',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Ogłoszenia o pracę z terminem, płacą i formularzem dla kandydata. Zgłoszenia zbiera wtyczka Formularze.',
  needs: { schedule: true },
  settings: [
    {
      title: 'Oferty pracy',
      fields: [
        {
          name: 'form',
          label: 'Identyfikator formularza dla kandydatów',
          type: 'text',
          default: 'rekrutacja',
          help: 'Formularz utwórz w ustawieniach wtyczki Formularze, z polem na plik CV i zgodą na przetwarzanie danych.',
        },
      ],
    },
  ],
  register(api) {
    const isOpen = (values: Record<string, any>): boolean =>
      !values.jb_stop && !(isDay(values.jb_until) && values.jb_until < today(option('timezone')));
    api.addType({
      name: JOB,
      label: t('Oferty pracy'),
      singular: t('Oferta pracy'),
      slug: 'praca',
      archive: true,
      supports: ['editor', 'excerpt', 'revisions'],
      taxonomies: [],
    });
    api.addPostFields('Oferta pracy', FIELDS, { types: [JOB] });
    styled(api);
    newDay(api);
    around(api, JOB, async (post, values) => ({
      before: `${isOpen(values) ? '' : `<p class="kit-note"><strong>${say('Nabór się zakończył.')}</strong></p>`}${await facts([...['jb_city', 'jb_where', 'jb_contract'].map(fieldOf), { name: 'pay', label: 'Płaca', type: 'text' }, ...['jb_start', 'jb_until'].map(fieldOf)], { ...values, jb_city: placeOf(values), pay: pay(values) })}`,
      after: isOpen(values)
        ? `<h2 id="aplikuj">${say('Zgłoś się')}</h2>${await renderBlock('form', { form: text(values.jb_form) || text(api.settings().form) || 'rekrutacja' }, post)}`
        : '',
    }));
    describe(api, JOB, (post, values, url) =>
      isOpen(values)
        ? {
            '@type': 'JobPosting',
            title: post.title,
            url,
            description: plain(openText(post.content)) || post.title,
            datePosted: post.published_at?.slice(0, 10),
            ...(isDay(values.jb_until) ? { validThrough: `${values.jb_until}T23:59` } : {}),
            hiringOrganization: { '@type': 'Organization', name: option('site_title'), sameAs: siteUrl('/') },
            ...(values.jb_where === 'remote'
              ? { jobLocationType: 'TELECOMMUTE', applicantLocationRequirements: { '@type': 'Country', name: countryOf(values) } }
              : {
                  jobLocation: {
                    '@type': 'Place',
                    address: { '@type': 'PostalAddress', addressLocality: text(values.jb_city), addressCountry: countryOf(values) },
                  },
                }),
            ...([values.jb_contract ?? []].flat().length ? { employmentType: [values.jb_contract].flat() } : {}),
            ...(pay(values)
              ? {
                  baseSalary: {
                    '@type': 'MonetaryAmount',
                    currency: currencyOf(values),
                    value: {
                      '@type': 'QuantitativeValue',
                      minValue: (toCents(values.jb_from) ?? toCents(values.jb_to))! / 100,
                      maxValue: (toCents(values.jb_to) ?? toCents(values.jb_from))! / 100,
                      unitText: PER[values.jb_per] ? values.jb_per : 'MONTH',
                    },
                  },
                }
              : {}),
          }
        : null,
    );
    api.addBlock({
      name: 'jobs-list',
      label: 'Oferty pracy',
      icon: 'job',
      category: 'dynamic',
      description: 'Lista trwających naborów.',
      keywords: 'praca rekrutacja kariera',
      fields: [
        {
          name: 'find',
          label: 'Pokaż wyszukiwanie',
          type: 'toggle',
          help: 'Goście szukają po słowach, miejscowości, umowie i pracy zdalnej.',
        },
        { name: 'count', label: 'Ofert na stronie listy', type: 'number', default: 50, min: 5, max: 200 },
      ],
      render: async (attributes) => {
        const day = today(option('timezone'));
        const still: Condition = {
          sql: "p.id NOT IN (SELECT post_id FROM {field_facts} WHERE (name = 'jb_stop' AND word = '1') OR (name = 'jb_until' AND word < ?))",
          params: [day],
        };
        const names = ['szukaj', 'miejsce', 'gdzie', 'umowa', 'kraj'];
        const [words, city, where, contract, country] = names.map((name) => (attributes.find ? asked(name) : ''));
        const { posts, total, pages, page } = await queryPosts({
          type: JOB,
          open: true,
          order: 'position',
          direction: 'asc',
          perPage: attributes.count || 50,
          page: askedPage(),
          only: [
            still,
            ...withWords(words, ['jb_city']),
            ...(city ? [whereFact('jb_city', { is: [city] })] : []),
            ...(where ? [whereFact('jb_where', { is: [where] })] : []),
            ...(contract ? [whereFact('jb_contract', { is: [contract] })] : []),
            // Offers from before the field are in Poland.
            ...(country === 'PL'
              ? [{ sql: "p.id NOT IN (SELECT post_id FROM {field_facts} WHERE name = 'jb_country' AND UPPER(word) <> 'PL')", params: [] }]
              : country
                ? [whereFact('jb_country', { is: [country, country.toLowerCase()] })]
                : []),
          ],
        });
        const list = await withValues(posts);
        const known = async (name: string): Promise<string[]> =>
          (
            await all<{ word: string }>(
              `SELECT DISTINCT f.word FROM {field_facts} f JOIN {posts} p ON p.id = f.post_id WHERE f.name = ? AND p.type = ? AND p.status = 'publish' AND ${still.sql} ORDER BY f.word LIMIT 300`,
              name,
              JOB,
              ...still.params,
            )
          )
            .map((row) => row.word)
            .filter(Boolean);
        const choices = (options: Record<string, string>): [string, string][] =>
          Object.entries(options).map(([value, label]) => [value, t(label)]);
        let form = '';
        if (attributes.find) {
          const countries = [...new Set((await known('jb_country')).map((code) => code.toUpperCase()))].filter((code) =>
            /^[A-Z]{2}$/.test(code),
          );
          form = `${narrowHtml(
            [
              wordsField(),
              choiceField(
                'miejsce',
                'Miejscowość',
                (await known('jb_city')).map((name) => [name, name]),
              ),
              choiceField('gdzie', 'Gdzie praca', choices(WHERE)),
              choiceField('umowa', 'Umowa', choices(CONTRACTS)),
              countries.some((code) => code !== 'PL')
                ? choiceField(
                    'kraj',
                    'Kraj',
                    [...new Set(['PL', ...countries])].map((code) => [code, countryName(code)]),
                  )
                : '',
            ],
            names,
          )}<p role="status">${say('Oferty: {count}', { count: total })}</p>`;
        }
        if (!list.length && [words, city, where, contract, country].some(Boolean))
          return `${form}<p>${say('Żadna oferta nie pasuje do tych warunków.')}</p>`;
        return list.length
          ? `${form}<ul class="kit-files">${(await Promise.all(list.map(async ({ post, values }) => `<li><h3><a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a></h3><p>${escapeHtml([placeOf(values), WHERE[values.jb_where] && t(WHERE[values.jb_where]), pay(values)].filter(Boolean).join(', '))}${isDay(values.jb_until) ? `<br><small>${say('Zgłoszenia do {date}', { date: dayText(values.jb_until) })}</small>` : ''}</p></li>`))).join('')}</ul>${pagerHtml(page, pages)}`
          : `<p>${say('Teraz nikogo nie szukamy.')}</p>`;
      },
    });
  },
} satisfies Plugin;
