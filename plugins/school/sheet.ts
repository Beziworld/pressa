import { delimiterOf, parseCsv, withoutGuard } from '@/core/csv';
import { t } from '@/core/i18n';

/** Reads timetables of many classes from one sheet. */
export interface Lesson {
  day: string;
  from: string;
  to: string;
  what: string;
  who: string;
  where: string;
}
export interface Sheet {
  classes: { name: string; lessons: Lesson[] }[];
  /** Rows that say too little, in words for the person who prepared the file. */
  wrong: string[];
}
const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/ł/g, 'l')
    .replace(/['’ʼ]/g, '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}0-9]+/gu, ' ')
    .trim();
const alike = (words: string[]): string[] => words.map(plain);
/** Names of columns in every language of the panel, so that the sample file can be loaded in the language it was taken in. */
const HEADS: Record<string, string[]> = {
  class: alike(['klasa', 'oddział', 'class', 'klasse', 'клас', 'třída', 'classe', 'clase']),
  day: alike(['dzień', 'dzień tygodnia', 'day', 'tag', 'wochentag', 'день', 'den', 'jour', 'día', 'giorno']),
  from: alike([
    ...['od', 'godzina', 'początek', 'from', 'start', 'time', 'ab', 'von', 'uhrzeit', 'beginn'],
    ...['від', 'з', 'година', 'hodina', 'začátek', 'de', 'heure', 'début', 'desde', 'hora', 'da', 'ora', 'inizio'],
  ]),
  to: alike(['do', 'koniec', 'to', 'end', 'bis', 'ende', 'до', 'кінець', 'konec', 'à', 'fin', 'hasta', 'a', 'fine']),
  what: alike(['przedmiot', 'lekcja', 'zajęcia', 'subject', 'lesson', 'fach', 'предмет', 'předmět', 'matière', 'asignatura', 'materia']),
  who: alike([
    ...['nauczyciel', 'prowadzący', 'teacher', 'lehrer', 'lehrkraft', 'lehrerin', 'учитель', 'вчитель', 'učitel'],
    ...['enseignant', 'professeur', 'profesor', 'docente', 'insegnante'],
  ]),
  where: alike(['sala', 'room', 'raum', 'klassenraum', 'зала', 'кабінет', 'učebna', 'salle', 'aula']),
};
const DAY_NAMES = [
  [
    '1',
    'poniedziałek',
    'pon',
    'pn',
    'monday',
    'mon',
    'montag',
    'mo',
    'понеділок',
    'пн',
    'pondělí',
    'po',
    'lundi',
    'lunes',
    'lunedì',
    'lun',
    'lu',
  ],
  ['2', 'wtorek', 'wt', 'tuesday', 'tue', 'dienstag', 'di', 'вівторок', 'вт', 'úterý', 'út', 'mardi', 'martes', 'martedì', 'mar', 'ma'],
  [
    '3',
    'środa',
    'śr',
    'wednesday',
    'wed',
    'mittwoch',
    'mi',
    'середа',
    'ср',
    'středa',
    'st',
    'mercredi',
    'miércoles',
    'mercoledì',
    'mer',
    'me',
  ],
  [
    '4',
    'czwartek',
    'czw',
    'cz',
    'thursday',
    'thu',
    'donnerstag',
    'do',
    'четвер',
    'чт',
    'čtvrtek',
    'čt',
    'jeudi',
    'jueves',
    'giovedì',
    'jeu',
    'gio',
  ],
  ['5', 'piątek', 'pt', 'friday', 'fri', 'freitag', 'fr', 'п’ятниця', 'пт', 'pátek', 'pá', 'vendredi', 'viernes', 'venerdì', 'ven', 'vie'],
  ['6', 'sobota', 'sob', 'sb', 'saturday', 'sat', 'samstag', 'sa', 'субота', 'сб', 'so', 'samedi', 'sábado', 'sabato', 'sam'],
].map(alike);
const hour = (text: string): string => {
  const found = /^(\d{1,2})[:.](\d\d)$/.exec(text.trim());
  return found && Number(found[1]) < 24 && Number(found[2]) < 60 ? `${found[1].padStart(2, '0')}:${found[2]}` : '';
};
export const MOST = 200;

export function readPlans(text: string): Sheet {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''), delimiterOf(text)).map((row) => row.map((cell) => withoutGuard(cell).trim()));
  const head = (rows[0] ?? []).map(plain);
  const at = Object.fromEntries(Object.entries(HEADS).map(([name, words]) => [name, head.findIndex((cell) => words.includes(cell))]));
  const missing = (
    [
      ['class', 'klasa'],
      ['day', 'dzień'],
      ['from', 'od'],
      ['what', 'przedmiot'],
    ] as const
  ).filter(([name]) => at[name] < 0);
  if (missing.length)
    throw new Error(t('W pierwszym wierszu brakuje kolumn: {names}.', { names: missing.map(([, label]) => t(label)).join(', ') }));
  const classes = new Map<string, { name: string; lessons: Lesson[] }>();
  const wrong: string[] = [];
  for (const [index, row] of rows.entries()) {
    if (!index || !row.some(Boolean)) continue;
    const cell = (name: string): string => (at[name] < 0 ? '' : (row[at[name]] ?? '').slice(0, 200));
    const [start, end = ''] = cell('from').split(/\s*[-\u2013]\s*/);
    const day = DAY_NAMES.findIndex((names) => names.includes(plain(cell('day')))) + 1;
    const lesson = {
      day: String(day),
      from: hour(start),
      to: hour(cell('to') || end),
      what: cell('what'),
      who: cell('who'),
      where: cell('where'),
    };
    const lacks = [!cell('class') && t('klasa'), !day && t('dzień'), !lesson.from && t('godzina'), !lesson.what && t('przedmiot')].filter(
      Boolean,
    );
    if (lacks.length) {
      wrong.push(t('Wiersz {row}: {what}', { row: index + 1, what: lacks.join(', ') }));
      continue;
    }
    const key = cell('class').toLowerCase();
    if (!classes.has(key)) classes.set(key, { name: cell('class'), lessons: [] });
    const list = classes.get(key)!.lessons;
    if (list.length < MOST) list.push(lesson);
    else wrong.push(t('Wiersz {row}: {what}', { row: index + 1, what: t('klasa ma już {count} lekcji', { count: MOST }) }));
  }
  for (const one of classes.values()) one.lessons.sort((a, b) => a.day.localeCompare(b.day) || a.from.localeCompare(b.from));
  return { classes: [...classes.values()], wrong };
}
