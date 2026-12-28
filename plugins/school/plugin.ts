import { labels, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import type { Plugin } from '@/core/plugins';
import { option } from '@/core/options';
import { meta, permalink, findPost } from '@/core/posts';
import { escapeHtml } from '@/core/util';
import { around, dayText, entries, isDay, later, mondayOf, newDay, say, styled, today } from '../shared/entry';
import { ALLERGENS } from '../restaurant/model';

const CLASS = 'class_plan';
const MEALS = 'school_meals';
const DAYS: Record<string, string> = labels({ 1: 'Poniedziałek', 2: 'Wtorek', 3: 'Środa', 4: 'Czwartek', 5: 'Piątek', 6: 'Sobota' });
const PLAN: Field[] = [
  {
    name: 'sc_lessons',
    label: 'Godziny lekcyjne',
    type: 'repeater',
    button: 'Dodaj lekcję',
    max: 80,
    fields: [
      { name: 'day', label: 'Dzień', type: 'select', required: true, options: DAYS },
      { name: 'from', label: 'Od', type: 'time', required: true },
      { name: 'to', label: 'Do', type: 'time' },
      { name: 'what', label: 'Przedmiot', type: 'text', required: true },
      { name: 'who', label: 'Nauczyciel', type: 'text' },
      { name: 'where', label: 'Sala', type: 'text' },
    ],
  },
  { name: 'sc_note', label: 'Zmiany i zastępstwa', type: 'textarea', help: 'Pokażemy je nad planem.' },
  { name: 'sc_note_until', label: 'Pokazuj zmiany do dnia', type: 'date' },
];
const MENU: Field[] = [
  { name: 'sc_week', label: 'Tydzień od poniedziałku', type: 'date', required: true },
  {
    name: 'sc_days',
    label: 'Dni',
    type: 'repeater',
    button: 'Dodaj dzień',
    max: 7,
    fields: [
      { name: 'day', label: 'Dzień', type: 'select', required: true, options: DAYS },
      { name: 'morning', label: 'Śniadanie', type: 'textarea' },
      { name: 'noon', label: 'Obiad', type: 'textarea' },
      { name: 'later', label: 'Podwieczorek', type: 'textarea' },
      { name: 'allergens', label: 'Alergeny', type: 'checkbox', options: ALLERGENS },
    ],
  },
];
interface Lesson {
  day: string;
  from: string;
  to: string;
  what: string;
  who: string;
  where: string;
}

/** The week as a table: hours down, days across. A phone shows it day by day. */
export function planHtml(values: Record<string, any>, day: string): string {
  const list = (Array.isArray(values.sc_lessons) ? values.sc_lessons : []).filter(
    (row: any): row is Lesson => row?.day in DAYS && /^\d\d:\d\d/.test(row.from) && row.what,
  );
  if (!list.length) return `<p>${say('Plan jest jeszcze pusty.')}</p>`;
  const days = Object.keys(DAYS).filter((one) => list.some((lesson: Lesson) => lesson.day === one));
  const hours = [
    ...new Set(list.map((lesson: Lesson) => `${lesson.from.slice(0, 5)}${lesson.to ? `-${lesson.to.slice(0, 5)}` : ''}`)),
  ].sort() as string[];
  const cell = (one: string, hour: string): string =>
    list
      .filter(
        (lesson: Lesson) => lesson.day === one && `${lesson.from.slice(0, 5)}${lesson.to ? `-${lesson.to.slice(0, 5)}` : ''}` === hour,
      )
      .map(
        (lesson: Lesson) =>
          `<b>${escapeHtml(lesson.what)}</b>${lesson.who || lesson.where ? `<br><small>${escapeHtml([lesson.who, lesson.where && t('sala {name}', { name: lesson.where })].filter(Boolean).join(', '))}</small>` : ''}`,
      )
      .join('<hr>');
  const note = String(values.sc_note ?? '').trim();
  return `${note && !(isDay(values.sc_note_until) && values.sc_note_until < day) ? `<p class="kit-note"><strong>${say('Zmiany w planie')}:</strong> ${escapeHtml(note).replace(/\n/g, '<br>')}</p>` : ''}<div class="kit-scroll" tabindex="0" role="region" aria-label="${say('Plan lekcji')}"><table class="kit-table"><thead><tr><th scope="col">${say('Godzina')}</th>${days.map((one) => `<th scope="col">${say(DAYS[one])}</th>`).join('')}</tr></thead><tbody>${hours.map((hour) => `<tr><th scope="row">${escapeHtml(hour)}</th>${days.map((one) => `<td>${cell(one, hour)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
export function mealsHtml(values: Record<string, any>): string {
  const rows = (Array.isArray(values.sc_days) ? values.sc_days : [])
    .filter((row: any) => row?.day in DAYS)
    .sort((a: any, b: any) => Number(a.day) - Number(b.day));
  const used = [...new Set(rows.flatMap((row: any) => [row.allergens ?? []].flat()))].filter(
    (name): name is string => String(name) in ALLERGENS,
  );
  const kinds = [
    ['morning', 'Śniadanie'],
    ['noon', 'Obiad'],
    ['later', 'Podwieczorek'],
  ].filter(([name]) => rows.some((row: any) => String(row[name] ?? '').trim()));
  const number = (name: string): number => Object.keys(ALLERGENS).indexOf(name) + 1;
  return rows.length
    ? `<div class="kit-scroll" tabindex="0" role="region" aria-label="${say('Jadłospis')}"><table class="kit-table"><caption>${isDay(values.sc_week) ? say('Tydzień od {from} do {to}', { from: dayText(mondayOf(values.sc_week)), to: dayText(later(mondayOf(values.sc_week), 6)) }) : ''}</caption><thead><tr><th scope="col">${say('Dzień')}</th>${kinds.map(([, label]) => `<th scope="col">${say(label)}</th>`).join('')}<th scope="col">${say('Alergeny')}</th></tr></thead><tbody>${rows
        .map(
          (row: any) =>
            `<tr><th scope="row">${say(DAYS[row.day])}</th>${kinds.map(([name]) => `<td>${escapeHtml(row[name] ?? '').replace(/\n/g, '<br>')}</td>`).join('')}<td>${[
              row.allergens ?? [],
            ]
              .flat()
              .filter((name: string) => name in ALLERGENS)
              .map((name: string) => `<abbr title="${say(ALLERGENS[name])}">${number(name)}</abbr>`)
              .join(', ')}</td></tr>`,
        )
        .join('')}</tbody></table></div>${
        used.length
          ? `<p><small>${say('Alergeny')}: ${used
              .sort((a, b) => number(a) - number(b))
              .map((name) => `${number(name)} ${say(ALLERGENS[name])}`)
              .join(', ')}.</small></p>`
          : ''
      }`
    : `<p>${say('Jadłospis jest jeszcze pusty.')}</p>`;
}

export default {
  slug: 'school',
  name: 'Szkoła i przedszkole',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Plany lekcji ze zmianami i jadłospisy na tydzień z alergenami.',
  needs: { schedule: true },
  register(api) {
    labels({ morning: 'Śniadanie', noon: 'Obiad', later: 'Podwieczorek' });
    const day = (): string => today(option('timezone'));
    api.addType({
      name: CLASS,
      label: t('Plany lekcji'),
      singular: t('Plan klasy'),
      slug: 'plan-lekcji',
      archive: true,
      supports: ['editor', 'revisions'],
      taxonomies: [],
    });
    api.addType({
      name: MEALS,
      label: t('Jadłospisy'),
      singular: t('Jadłospis'),
      slug: 'jadlospis',
      archive: true,
      supports: ['editor', 'revisions'],
      taxonomies: [],
    });
    api.addPostFields('Plan', PLAN, { types: [CLASS] });
    api.addPostFields('Jadłospis', MENU, { types: [MEALS] });
    styled(api);
    around(api, CLASS, async (_, values) => ({ before: planHtml(values, day()) }));
    around(api, MEALS, async (_, values) => ({ before: mealsHtml(values) }));
    api.addBlock({
      name: 'school-plan',
      label: 'Plan lekcji',
      icon: 'calendar',
      category: 'dynamic',
      description: 'Plan jednej klasy albo lista planów.',
      keywords: 'szkoła lekcje klasa zastępstwa',
      fields: [{ name: 'class', label: 'Klasa', type: 'post', postType: CLASS, help: 'Pusta: lista wszystkich klas.' }],
      render: async (attributes) => {
        const one = Number(attributes.class) ? await findPost(Number(attributes.class)) : undefined;
        if (one) return one.status === 'publish' ? `<h3>${escapeHtml(one.title)}</h3>${planHtml(await meta(one.id), day())}` : '';
        const list = await entries(CLASS);
        return list.length
          ? `<ul class="kit-files">${(await Promise.all(list.map(async ({ post }) => `<li><a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a></li>`))).join('')}</ul>`
          : `<p>${say('Plan jest jeszcze pusty.')}</p>`;
      },
    });
    api.addBlock({
      name: 'school-meals',
      label: 'Jadłospis',
      icon: 'recipe',
      category: 'dynamic',
      description: 'Bieżący tydzień, a gdy jest już wpisany, także następny.',
      keywords: 'przedszkole obiady stołówka',
      fields: [],
      render: async () => {
        const now = mondayOf(day());
        const weeks = (await entries(MEALS))
          .filter(({ values }) => isDay(values.sc_week) && [now, later(now, 7)].includes(mondayOf(values.sc_week)))
          .sort((a, b) => String(a.values.sc_week).localeCompare(String(b.values.sc_week)));
        return weeks.length
          ? weeks.map(({ values }) => mealsHtml(values)).join('')
          : `<p>${say('Jadłospisu na ten tydzień jeszcze nie ma.')}</p>`;
      },
    });
    newDay(api);
  },
} satisfies Plugin;
