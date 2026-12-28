import { labels, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import type { Plugin } from '@/core/plugins';
import { option } from '@/core/options';
import { escapeHtml } from '@/core/util';
import { around, dayText, entries, isDay, later, mondayOf, newDay, say, styled, today } from '../shared/entry';

const WEEK = 'intentions';
const FIELDS: Field[] = [
  { name: 'pr_week', label: 'Tydzień od dnia', type: 'date', required: true, help: 'Zwykle niedziela. Pokażemy siedem dni.' },
  {
    name: 'pr_rows',
    label: 'Intencje',
    type: 'repeater',
    button: 'Dodaj intencję',
    max: 120,
    fields: [
      { name: 'day', label: 'Dzień', type: 'date', required: true },
      { name: 'hour', label: 'Godzina', type: 'time', required: true },
      { name: 'what', label: 'Intencja', type: 'textarea', required: true },
      { name: 'where', label: 'Miejsce', type: 'text' },
    ],
  },
];
const KINDS: Record<string, string> = labels({
  sunday: 'Niedziele i święta',
  weekday: 'Dni powszednie',
  saturday: 'Sobota',
  other: 'Inne',
});

export function intentionsHtml(values: Record<string, any>): string {
  const rows = (Array.isArray(values.pr_rows) ? values.pr_rows : [])
    .filter((row: any) => isDay(row?.day) && row.what)
    .sort((a: any, b: any) => `${a.day}${a.hour}`.localeCompare(`${b.day}${b.hour}`));
  const days = [...new Set<string>(rows.map((row: any) => row.day))];
  return days.length
    ? days
        .map(
          (day) =>
            `<h3>${escapeHtml(dayText(day, { weekday: 'long', day: 'numeric', month: 'long' }))}</h3><ul class="kit-files">${rows
              .filter((row: any) => row.day === day)
              .map(
                (row: any) =>
                  `<li><b>${escapeHtml(String(row.hour ?? '').slice(0, 5))}</b> ${escapeHtml(row.what).replace(/\n/g, '<br>')}${row.where ? ` <small>(${escapeHtml(row.where)})</small>` : ''}</li>`,
              )
              .join('')}</ul>`,
        )
        .join('')
    : `<p>${say('Intencji na ten tydzień jeszcze nie wpisano.')}</p>`;
}

export default {
  slug: 'parish',
  name: 'Parafia',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Intencje na tydzień i godziny nabożeństw. Kalendarz prowadzi wtyczka Rezerwacje i wydarzenia, a składki Darowizny.',
  needs: { schedule: true },
  settings: [
    {
      title: 'Nabożeństwa',
      help: 'Pokaże je blok „Msze i nabożeństwa”.',
      fields: [
        {
          name: 'times',
          label: 'Godziny',
          type: 'repeater',
          button: 'Dodaj',
          max: 40,
          fields: [
            { name: 'kind', label: 'Kiedy', type: 'select', required: true, options: KINDS },
            { name: 'hours', label: 'Godziny', type: 'text', required: true, placeholder: '8:00, 10:00, 18:00' },
            { name: 'about', label: 'Opis', type: 'text', placeholder: 'suma, msza dla dzieci' },
          ],
        },
      ],
    },
  ],
  register(api) {
    api.addType({
      name: WEEK,
      label: t('Intencje'),
      singular: t('Tydzień intencji'),
      slug: 'intencje',
      archive: true,
      supports: ['editor', 'revisions'],
      taxonomies: [],
    });
    api.addPostFields('Intencje', FIELDS, { types: [WEEK] });
    api.addStrings(() =>
      (Array.isArray(api.settings().times) ? api.settings().times : []).map((row: any) => String(row?.about ?? '')).filter(Boolean),
    );
    styled(api);
    newDay(api);
    around(api, WEEK, async (_, values) => ({ before: intentionsHtml(values) }));
    api.addBlock({
      name: 'parish-intentions',
      label: 'Intencje',
      icon: 'calendar',
      category: 'dynamic',
      description: 'Intencje na bieżący tydzień.',
      keywords: 'msza parafia kościół',
      fields: [],
      render: async () => {
        const day = today(option('timezone'));
        const list = (await entries(WEEK))
          .filter(({ values }) => isDay(values.pr_week))
          .sort((a, b) => String(b.values.pr_week).localeCompare(String(a.values.pr_week)));
        const now =
          list.find(({ values }) => values.pr_week <= day && later(values.pr_week, 6) >= day) ??
          list.find(({ values }) => values.pr_week <= later(mondayOf(day), 7) && later(values.pr_week, 6) >= day);
        return now ? intentionsHtml(now.values) : `<p>${say('Intencji na ten tydzień jeszcze nie wpisano.')}</p>`;
      },
    });
    api.addBlock({
      name: 'parish-times',
      label: 'Msze i nabożeństwa',
      icon: 'clock',
      category: 'dynamic',
      description: 'Godziny z ustawień wtyczki.',
      keywords: 'msza godziny kościół',
      fields: [],
      render: () => {
        const rows = (Array.isArray(api.settings().times) ? api.settings().times : []).filter((row: any) => row?.hours);
        return rows.length
          ? `<table class="kit-table"><tbody>${Object.entries(KINDS)
              .flatMap(([kind, label]) => {
                const own = rows.filter((row: any) => row.kind === kind);
                return own.length
                  ? [
                      `<tr><th scope="row">${say(label)}</th><td>${own.map((row: any) => `<b>${escapeHtml(row.hours)}</b>${row.about ? ` <small>${say(String(row.about))}</small>` : ''}`).join('<br>')}</td></tr>`,
                    ]
                  : [];
              })
              .join('')}</tbody></table>`
          : `<p>${say('Godzin jeszcze nie wpisano.')}</p>`;
      },
    });
  },
} satisfies Plugin;
