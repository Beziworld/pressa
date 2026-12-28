import { labels, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import { renderBlock } from '@/core/blocks';
import type { Plugin } from '@/core/plugins';
import { option } from '@/core/options';
import { permalink } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml, plain } from '@/core/util';
import { toCents } from '../shop/money';
import { around, dayText, describe, entries, facts, isDay, newDay, say, styled, today } from '../shared/entry';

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
const FIELDS: Field[] = [
  { name: 'jb_city', label: 'Miejscowość', type: 'text', required: true },
  { name: 'jb_where', label: 'Gdzie praca', type: 'select', required: true, default: 'site', options: WHERE },
  { name: 'jb_contract', label: 'Umowa', type: 'checkbox', options: CONTRACTS },
  { name: 'jb_from', label: 'Płaca od (zł brutto)', type: 'text' },
  { name: 'jb_to', label: 'Płaca do (zł brutto)', type: 'text' },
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
const text = (value: unknown): string => String(value ?? '').trim();
const pay = (values: Record<string, any>): string => {
  const [from, to] = [toCents(values.jb_from), toCents(values.jb_to)].map((cents) =>
    cents === null ? '' : (cents / 100).toLocaleString('pl', { maximumFractionDigits: 2 }),
  );
  return from || to ? `${from && to && from !== to ? `${from}-${to}` : from || to} zł ${t(PER[values.jb_per] ?? PER.MONTH)}` : '';
};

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
      before: `${isOpen(values) ? '' : `<p class="kit-note"><strong>${say('Nabór się zakończył.')}</strong></p>`}${await facts([...FIELDS.slice(0, 3), { name: 'pay', label: 'Płaca', type: 'text' }, ...FIELDS.slice(6, 8)], { ...values, pay: pay(values) })}`,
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
            description: plain(post.content) || post.title,
            datePosted: post.published_at?.slice(0, 10),
            ...(isDay(values.jb_until) ? { validThrough: `${values.jb_until}T23:59` } : {}),
            hiringOrganization: { '@type': 'Organization', name: option('site_title'), sameAs: siteUrl('/') },
            ...(values.jb_where === 'remote'
              ? { jobLocationType: 'TELECOMMUTE', applicantLocationRequirements: { '@type': 'Country', name: 'PL' } }
              : {
                  jobLocation: {
                    '@type': 'Place',
                    address: { '@type': 'PostalAddress', addressLocality: text(values.jb_city), addressCountry: 'PL' },
                  },
                }),
            ...([values.jb_contract ?? []].flat().length ? { employmentType: [values.jb_contract].flat() } : {}),
            ...(pay(values)
              ? {
                  baseSalary: {
                    '@type': 'MonetaryAmount',
                    currency: 'PLN',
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
      fields: [],
      render: async () => {
        const list = (await entries(JOB)).filter(({ values }) => isOpen(values));
        return list.length
          ? `<ul class="kit-files">${(await Promise.all(list.map(async ({ post, values }) => `<li><h3><a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a></h3><p>${escapeHtml([text(values.jb_city), WHERE[values.jb_where] && t(WHERE[values.jb_where]), pay(values)].filter(Boolean).join(', '))}${isDay(values.jb_until) ? `<br><small>${say('Zgłoszenia do {date}', { date: dayText(values.jb_until) })}</small>` : ''}</p></li>`))).join('')}</ul>`
          : `<p>${say('Teraz nikogo nie szukamy.')}</p>`;
      },
    });
  },
} satisfies Plugin;
