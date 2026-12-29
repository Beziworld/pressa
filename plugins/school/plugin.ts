import { labels, language, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import type { Plugin } from '@/core/plugins';
import { option } from '@/core/options';
import { allows, canEdit } from '@/core/access';
import { mayRead } from '@/core/closed';
import { csvLine, decodeText } from '@/core/csv';
import { meta, permalink, findPost, queryPosts, savePost, type Post } from '@/core/posts';
import type { User } from '@/core/users';
import { currentVisit } from '@/core/visit';
import { escapeHtml } from '@/core/util';
import { around, dayText, entries, isDay, later, mondayOf, newDay, say, styled, today } from '../shared/entry';
import { ALLERGENS } from '../restaurant/model';
import { MOST, readPlans, type Lesson, type Sheet } from './sheet';

const CLASS = 'class_plan';
const MEALS = 'school_meals';
const DAYS: Record<string, string> = labels({ 1: 'Poniedziałek', 2: 'Wtorek', 3: 'Środa', 4: 'Czwartek', 5: 'Piątek', 6: 'Sobota' });
const PLAN: Field[] = [
  {
    name: 'sc_lessons',
    label: 'Godziny lekcyjne',
    type: 'repeater',
    button: 'Dodaj lekcję',
    max: MOST,
    fields: [
      { name: 'day', label: 'Dzień', type: 'select', required: true, options: DAYS },
      { name: 'from', label: 'Od', type: 'time', required: true },
      { name: 'to', label: 'Do', type: 'time' },
      { name: 'what', label: 'Przedmiot', type: 'text', required: true },
      { name: 'who', label: 'Nauczyciel', type: 'text' },
      { name: 'where', label: 'Sala', type: 'text' },
    ],
  },
  {
    name: 'sc_changes',
    label: 'Zastępstwa',
    type: 'repeater',
    button: 'Dodaj zastępstwo',
    max: 300,
    help: 'Pokażemy je nad planem, w planie nauczyciela i na liście zastępstw. Po swoim dniu znikną same.',
    fields: [
      { name: 'date', label: 'Dzień', type: 'date', required: true },
      { name: 'from', label: 'Lekcja od godziny', type: 'time', required: true },
      { name: 'off', label: 'Lekcja odwołana', type: 'toggle' },
      { name: 'who', label: 'Kto zastępuje', type: 'text' },
      { name: 'what', label: 'Przedmiot', type: 'text', help: 'Puste pole: ten sam co w planie.' },
      { name: 'where', label: 'Sala', type: 'text', help: 'Puste pole: ta sama co w planie.' },
      { name: 'note', label: 'Uwagi', type: 'text' },
    ],
  },
  { name: 'sc_note', label: 'Ogłoszenie nad planem', type: 'textarea' },
  { name: 'sc_note_until', label: 'Pokazuj ogłoszenie do dnia', type: 'date' },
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
const lessonsOf = (values: Record<string, any>): Lesson[] =>
  (Array.isArray(values.sc_lessons) ? values.sc_lessons : []).filter(
    (row: any): row is Lesson => row?.day in DAYS && /^\d\d:\d\d/.test(row.from) && row.what,
  );
const spanOf = (lesson: Pick<Lesson, 'from' | 'to'>): string => `${lesson.from.slice(0, 5)}${lesson.to ? `-${lesson.to.slice(0, 5)}` : ''}`;
const weekdayOf = (day: string): string => String(new Date(`${day}T12:00:00Z`).getUTCDay() || 7);

export interface Change {
  date: string;
  from: string;
  off: boolean;
  /** The lesson from the plan that changes, if there is one at this hour. */ lesson?: Lesson;
  who: string;
  what: string;
  where: string;
  note: string;
}
/** Substitutions from a day on, each with the lesson of the plan it stands for. */
export function changesOf(values: Record<string, any>, day: string): Change[] {
  const lessons = lessonsOf(values);
  const text = (value: unknown): string => String(value ?? '').trim();
  return (Array.isArray(values.sc_changes) ? values.sc_changes : [])
    .filter((row: any) => isDay(row?.date) && row.date >= day && /^\d\d:\d\d/.test(row.from))
    .map((row: any): Change => {
      const at = lessons.filter((lesson) => lesson.day === weekdayOf(row.date) && lesson.from.slice(0, 5) === row.from.slice(0, 5));
      // A class split into groups has two lessons at once, and the subject tells which of them changes.
      const lesson = at.find((one) => one.what.toLowerCase() === text(row.what).toLowerCase()) ?? at[0];
      return {
        date: row.date,
        from: row.from.slice(0, 5),
        off: !!row.off,
        lesson,
        who: text(row.who),
        what: text(row.what) || lesson?.what || '',
        where: text(row.where) || lesson?.where || '',
        note: text(row.note),
      };
    })
    .sort((a: Change, b: Change) => a.date.localeCompare(b.date) || a.from.localeCompare(b.from));
}
/** Substitutions as a table; `name` adds a column with the class. */
export function changesHtml(list: (Change & { name?: string })[]): string {
  const named = list.some((one) => one.name);
  const head = [t('Dzień'), t('Godzina'), ...(named ? [t('Klasa')] : []), t('Lekcja'), t('Zastępstwo'), t('Uwagi')];
  return `<div class="kit-scroll" tabindex="0" role="region" aria-label="${say('Zastępstwa')}"><table class="kit-table"><caption>${say('Zastępstwa')}</caption><thead><tr>${head.map((label) => `<th scope="col">${escapeHtml(label)}</th>`).join('')}</tr></thead><tbody>${list
    .map(
      (one) =>
        `<tr><td>${escapeHtml(dayText(one.date, { weekday: 'short', day: 'numeric', month: 'short' }))}</td><td>${escapeHtml(one.lesson ? spanOf(one.lesson) : one.from)}</td>${named ? `<td>${escapeHtml(one.name ?? '')}</td>` : ''}<td>${escapeHtml(one.lesson ? [one.lesson.what, one.lesson.who].filter(Boolean).join(', ') : one.what)}</td><td>${one.off ? `<b>${say('odwołana')}</b>` : escapeHtml([one.who, one.what !== one.lesson?.what && one.lesson ? one.what : '', one.where && t('sala {name}', { name: one.where })].filter(Boolean).join(', '))}</td><td>${escapeHtml(one.note)}</td></tr>`,
    )
    .join('')}</tbody></table></div>`;
}
/** The week as a table: hours down, days across. A phone shows it day by day. */
export function planHtml(values: Record<string, any>, day: string): string {
  const list: (Lesson & { name?: string })[] = lessonsOf(values);
  const changes = changesOf(values, day);
  if (!list.length) return `<p>${say('Plan jest jeszcze pusty.')}</p>`;
  const days = Object.keys(DAYS).filter((one) => list.some((lesson) => lesson.day === one));
  const hours = [...new Set(list.map(spanOf))].sort();
  const cell = (one: string, hour: string): string =>
    list
      .filter((lesson) => lesson.day === one && spanOf(lesson) === hour)
      .map(
        (lesson) =>
          `<b>${escapeHtml(lesson.what)}</b>${lesson.name || lesson.who || lesson.where ? `<br><small>${escapeHtml([lesson.name ?? lesson.who, lesson.where && t('sala {name}', { name: lesson.where })].filter(Boolean).join(', '))}</small>` : ''}`,
      )
      .join('<hr>');
  const note = String(values.sc_note ?? '').trim();
  return `${note && !(isDay(values.sc_note_until) && values.sc_note_until < day) ? `<p class="kit-note"><strong>${say('Ogłoszenie')}:</strong> ${escapeHtml(note).replace(/\n/g, '<br>')}</p>` : ''}${changes.length ? changesHtml(changes) : ''}<div class="kit-scroll" tabindex="0" role="region" aria-label="${say('Plan lekcji')}"><table class="kit-table"><thead><tr><th scope="col">${say('Godzina')}</th>${days.map((one) => `<th scope="col">${say(DAYS[one])}</th>`).join('')}</tr></thead><tbody>${hours.map((hour) => `<tr><th scope="row">${escapeHtml(hour)}</th>${days.map((one) => `<td>${cell(one, hour)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const sameName = (one: string, other: string): boolean => one.trim().toLowerCase() === other.trim().toLowerCase();
/** The week of one teacher, put together from the plans of all classes, with lessons taken over and lost. */
export function teacherHtml(name: string, plans: { title: string; values: Record<string, any> }[], day: string): string {
  const lessons = plans.flatMap(({ title, values }) =>
    lessonsOf(values)
      .filter((lesson) => sameName(lesson.who ?? '', name))
      .map((lesson) => ({ ...lesson, name: title })),
  );
  const changes = plans
    .flatMap(({ title, values }) => changesOf(values, day).map((one) => ({ ...one, name: title })))
    .filter((one) => sameName(one.who, name) || (one.lesson && sameName(one.lesson.who ?? '', name)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.from.localeCompare(b.from));
  return `${changes.length ? changesHtml(changes) : ''}${lessons.length || !changes.length ? planHtml({ sc_lessons: lessons }, day) : ''}`;
}
export const teachersIn = (plans: { values: Record<string, any> }[]): string[] => {
  const names = new Map<string, string>();
  for (const { values } of plans)
    for (const name of [
      ...lessonsOf(values).map((lesson) => lesson.who),
      ...(Array.isArray(values.sc_changes) ? values.sc_changes : []).map((row: any) => row?.who),
    ]) {
      const text = String(name ?? '').trim();
      if (text && !names.has(text.toLowerCase())) names.set(text.toLowerCase(), text);
    }
  return [...names.values()].sort((a, b) => a.localeCompare(b, language()));
};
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
  description: 'Plany lekcji klas i nauczycieli z zastępstwami oraz jadłospisy na tydzień z alergenami.',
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
        if (one)
          return one.status === 'publish' && !one.password && (await mayRead(one, currentVisit()?.user))
            ? `<h3>${escapeHtml(one.title)}</h3>${planHtml(await meta(one.id), day())}`
            : '';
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
    const plans = async (): Promise<{ title: string; values: Record<string, any> }[]> =>
      (await entries(CLASS, 1000)).map(({ post, values }) => ({ title: post.title, values }));
    api.addBlock({
      name: 'school-teacher',
      label: 'Plan nauczyciela',
      icon: 'users',
      category: 'dynamic',
      description: 'Lekcje nauczyciela ze wszystkich klas razem z zastępstwami.',
      keywords: 'szkoła lekcje nauczyciel zastępstwa',
      fields: [{ name: 'teacher', label: 'Nauczyciel', type: 'text', help: 'Tak jak w planie klasy. Puste pole: gość wybiera z listy.' }],
      render: async (attributes) => {
        const all = await plans();
        const fixed = String(attributes.teacher ?? '').trim();
        if (fixed) return `<h3>${escapeHtml(fixed)}</h3>${teacherHtml(fixed, all, day())}`;
        const names = teachersIn(all);
        if (!names.length) return `<p>${say('Plan jest jeszcze pusty.')}</p>`;
        const asked = (currentVisit()?.url.searchParams.get('nauczyciel') ?? '').trim();
        const chosen = names.find((name) => sameName(name, asked));
        return `<form class="kit-form" method="get"><label>${say('Nauczyciel')}<select name="nauczyciel" required><option value="">${say('Wybierz')}</option>${names.map((name) => `<option${name === chosen ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select></label><button>${say('Pokaż plan')}</button></form>${chosen ? `<h3>${escapeHtml(chosen)}</h3>${teacherHtml(chosen, all, day())}` : ''}`;
      },
    });
    api.addBlock({
      name: 'school-changes',
      label: 'Zastępstwa',
      icon: 'refresh',
      category: 'dynamic',
      description: 'Zastępstwa i odwołane lekcje wszystkich klas, od dziś.',
      keywords: 'szkoła zmiany w planie nauczyciel',
      fields: [{ name: 'days', label: 'Na ile dni naprzód', type: 'number', default: 7, min: 1, max: 60 }],
      render: async (attributes) => {
        const last = later(day(), Math.min(60, Math.max(1, Number(attributes.days) || 7)) - 1);
        const list = (await plans())
          .flatMap(({ title, values }) => changesOf(values, day()).map((one) => ({ ...one, name: title })))
          .filter((one) => one.date <= last)
          .sort((a, b) => a.date.localeCompare(b.date) || a.from.localeCompare(b.from) || a.name.localeCompare(b.name, language()));
        return list.length ? changesHtml(list) : `<p>${say('Nie ma zastępstw.')}</p>`;
      },
    });

    /** Plans of all classes that are not in the trash, by a name written in small letters. */
    async function known(): Promise<Map<string, Post>> {
      const { posts } = await queryPosts({
        type: CLASS,
        status: ['publish', 'draft', 'pending', 'private', 'future'],
        language: null,
        perPage: 1000,
        total: false,
        order: 'title',
      });
      return new Map(posts.reverse().map((post) => [post.title.trim().toLowerCase(), post]));
    }
    const waiting = async (user: User): Promise<{ id: number; data: Sheet } | undefined> =>
      (await api.records.list<Sheet>('sheet', { ref: String(user.id), perPage: 1 }))[0];
    async function forget(user: User): Promise<void> {
      for (const one of await api.records.list('sheet', { ref: String(user.id) })) await api.records.remove(one.id);
    }
    api.addScreen({
      slug: 'plans',
      label: 'Plany lekcji z pliku',
      icon: 'table',
      capability: `edit.${CLASS}`,
      group: 'content',
      render: async ({ user }) => {
        const saved = await waiting(user);
        const upload = `<form method="post" enctype="multipart/form-data" class="panel"><h2>${say('Wczytaj plany z arkusza')}</h2><p class="muted">${say('Jeden plik CSV może mieć plany wszystkich klas. Pierwszy wiersz to nazwy kolumn: klasa, dzień, od, do, przedmiot, nauczyciel, sala. Zanim coś zmienimy, zobaczysz podsumowanie.')} <a href="/pressa/school/wzor.csv">${say('Pobierz wzór')}</a></p><div class="fields rows"><div><label class="label" for="s_file">${say('Plik CSV')}</label><input type="file" id="s_file" name="file" accept=".csv,.txt,text/csv,text/plain" required></div></div><div class="form-foot"><button class="${saved ? '' : 'primary'}" name="_action" value="read">${say('Wczytaj')}</button></div></form>`;
        if (!saved) return upload;
        const have = await known();
        const { classes, wrong } = saved.data;
        return `<form method="post" class="panel"><h2>${say('Do zapisania')}</h2>${
          wrong.length
            ? `<div class="notice warning"><p>${say('Pominiemy wiersze, w których czegoś brakuje:')}</p><ul>${wrong
                .slice(0, 30)
                .map((text) => `<li>${escapeHtml(text)}</li>`)
                .join('')}</ul>${wrong.length > 30 ? `<p>${say('I jeszcze: {count}.', { count: wrong.length - 30 })}</p>` : ''}</div>`
            : ''
        }${
          classes.length
            ? `<div class="table-wrap"><table class="list"><thead><tr><th>${say('Klasa')}</th><th>${say('Lekcje')}</th><th>${say('Nauczyciele')}</th><th>${say('Co się stanie')}</th></tr></thead><tbody>${classes
                .map((one) => {
                  const post = have.get(one.name.toLowerCase());
                  return `<tr><td><strong>${escapeHtml(one.name)}</strong></td><td class="num">${one.lessons.length}</td><td class="num">${new Set(one.lessons.map((lesson) => lesson.who.toLowerCase()).filter(Boolean)).size}</td><td>${!post ? say('powstanie nowy plan') : canEdit(user, post) ? say('zastąpi obecne lekcje') : say('pominiemy, bo nie możesz zmieniać tego planu')}</td></tr>`;
                })
                .join(
                  '',
                )}</tbody></table></div>${allows(user, 'publish', CLASS) ? `<p><label class="toggle"><input type="checkbox" name="live" value="1" checked> ${say('Opublikuj nowe plany od razu')}</label></p>` : ''}<p class="muted">${say('Zastępstwa, ogłoszenia i treść planów zostają. Poprzednie lekcje znajdziesz w historii zmian planu.')}</p>`
            : `<p>${say('W pliku nie ma żadnej pełnej lekcji.')}</p>`
        }<div class="form-foot">${classes.length ? `<button class="primary" name="_action" value="save">${say('Zapisz plany')}</button>` : ''}<button name="_action" value="close" formnovalidate>${say('Zrezygnuj')}</button></div></form>${upload}`;
      },
      actions: {
        read: async (form, { user }) => {
          const file = form.get('file');
          if (!(file instanceof File) || !file.size) throw new Error('Wybierz plik CSV.');
          if (file.size > 5 * 1048576) throw new Error('Plik może mieć najwyżej 5 MB.');
          const sheet = readPlans(decodeText(Buffer.from(await file.arrayBuffer())));
          await forget(user);
          await api.records.add('sheet', sheet, String(user.id));
          return t('Wczytane klasy: {count}. Sprawdź i zapisz.', { count: sheet.classes.length });
        },
        save: async (form, { user }) => {
          const saved = await waiting(user);
          if (!saved) throw new Error('Wczytaj plik jeszcze raz.');
          const have = await known();
          let [made, changed, left] = [0, 0, 0];
          for (const { name, lessons } of saved.data.classes) {
            const post = have.get(name.toLowerCase());
            if (post && !canEdit(user, post)) {
              left++;
              continue;
            }
            if (post) await savePost({ meta: { sc_lessons: lessons } }, post.id, user.id);
            else
              await savePost(
                {
                  type: CLASS,
                  title: name,
                  status: form.get('live') && allows(user, 'publish', CLASS) ? 'publish' : 'draft',
                  author_id: user.id,
                  meta: { sc_lessons: lessons },
                },
                undefined,
                user.id,
              );
            if (post) changed++;
            else made++;
          }
          await forget(user);
          return t('Nowe plany: {made}, zmienione: {changed}, pominięte: {left}.', { made, changed, left });
        },
        close: async (_, { user }) => forget(user),
      },
    });
    api.addRoute('wzor.csv', () => {
      const rows = [
        [t('klasa'), t('dzień'), t('od'), t('do'), t('przedmiot'), t('nauczyciel'), t('sala')],
        ['1a', t('poniedziałek'), '08:00', '08:45', t('Matematyka'), 'Anna Nowak', '12'],
      ];
      return new Response(`\uFEFF${rows.map(csvLine).join('')}`, {
        headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="plan.csv"' },
      });
    });
  },
} satisfies Plugin;
