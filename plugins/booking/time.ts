import { mainLanguage } from '@/core/i18n';

/** Moments and rules of repetition. Everything here only counts and knows nothing of the database. */
export const MINUTE = 6e4;
export const DAY = 864e5;
const parts = new Map<string, Intl.DateTimeFormat>();
/** What clocks of a zone show at a moment, as `2026-01-31T09:00`. */
export function local(at: number | string, zone: string): string {
  let format = parts.get(zone);
  if (!format)
    parts.set(
      zone,
      (format = new Intl.DateTimeFormat('sv-SE', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })),
    );
  return format.format(new Date(at)).replace(' ', 'T').replace('T24:', 'T00:');
}
/**
 * The moment when clocks of a zone show this time. An hour that is skipped in spring moves on by as
 * much as the clocks do; of an hour that comes twice in autumn the first one counts.
 */
export function moment(text: string, zone: string): number {
  const wanted = Date.parse(`${text}:00Z`);
  const shift = (at: number): number => Date.parse(`${local(at, zone)}:00Z`) - at;
  const [before, after] = [shift(wanted - DAY / 2), shift(wanted + DAY / 2)];
  for (const one of [before, after].sort((a, b) => b - a)) if (local(wanted - one, zone) === text) return wanted - one;
  return wanted - before;
}
export const iso = (at: number): string => new Date(at).toISOString();
export const isZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return !!zone;
  } catch {
    return false;
  }
};
export const addDays = (day: string, count: number): string => iso(Date.parse(`${day}T12:00:00Z`) + count * DAY).slice(0, 10);
/** Day of the week: 1 is Monday and 7 is Sunday. */
export const weekday = (day: string): number => new Date(`${day}T12:00:00Z`).getUTCDay() || 7;

export interface Rule {
  /** Local day and time of the first one. */ start: string;
  end: string;
  zone: string;
  repeat: '' | 'day' | 'week' | 'month' | 'year';
  every: number;
  /** Days of the week, for weekly ones. */ days: number[];
  /** Same day of the month, or the same weekday such as the second Tuesday. */ by: 'date' | 'weekday';
  /** Counts that weekday from the end of the month: 1 is the last one. */ back?: number;
  until: string;
  count: number;
  skip: string[];
  /** Dates outside of the rhythm. */ extra: string[];
}
export interface Span {
  start: number;
  end: number;
}
const MOST = 1500;
/** Days of a rule, in order. The list depends on nothing but the rule, so the same event always has the same dates. */
export function daysOf(rule: Rule, last: string): string[] {
  const first = rule.start.slice(0, 10);
  const end = rule.until && rule.until < last ? rule.until : last;
  const limit = rule.count > 0 ? Math.min(MOST, rule.count) : MOST;
  const every = Math.max(1, Math.trunc(rule.every) || 1);
  const days: string[] = [];
  const add = (day: string): boolean => {
    if (day >= first && day <= end) days.push(day);
    return day <= end && days.length < limit;
  };
  if (!rule.repeat) add(first);
  else if (rule.repeat === 'day')
    for (let day = first; add(day); day = addDays(day, every)) {
      /* The step does the work. */
    }
  else if (rule.repeat === 'week') {
    const wanted = (rule.days.length ? [...new Set(rule.days)] : [weekday(first)]).sort((a, b) => a - b);
    for (let monday = addDays(first, 1 - weekday(first)); monday <= end && days.length < limit; monday = addDays(monday, 7 * every))
      for (const one of wanted) if (days.length < limit) add(addDays(monday, one - 1));
  } else {
    const [year, month, date] = first.split('-').map(Number);
    const nth = Math.ceil(date / 7);
    for (let turn = 0; turn < MOST && days.length < limit; turn++) {
      const base = new Date(Date.UTC(year, month - 1 + turn * every * (rule.repeat === 'year' ? 12 : 1), 1, 12)).toISOString().slice(0, 10);
      if (base > end) break;
      const size = new Date(Date.UTC(Number(base.slice(0, 4)), Number(base.slice(5, 7)), 0)).getUTCDate();
      let on = date;
      if (rule.by === 'weekday' && rule.back) {
        const last = `${base.slice(0, 8)}${size}`;
        on = size - ((weekday(last) - weekday(first) + 7) % 7) - (rule.back - 1) * 7;
        if (on < 1) continue;
      } else if (rule.by === 'weekday') {
        on = 1 + ((weekday(first) - weekday(base) + 7) % 7) + (nth - 1) * 7;
        if (nth === 5) while (on > size) on -= 7;
      }
      // A month without this day is left out, as calendars do.
      if (on <= size) add(`${base.slice(0, 8)}${String(on).padStart(2, '0')}`);
    }
  }
  const skip = new Set(rule.skip);
  return [...new Set([...days, ...rule.extra.filter((day) => day <= last)])].filter((day) => !skip.has(day)).sort();
}
/** Moments of a rule. Each keeps the hour on local clocks, also after they change. */
export function spansOf(rule: Rule, last: string): Span[] {
  const [first, clock] = rule.start.split('T');
  const [lastDay, endClock] = rule.end.split('T');
  const nights = Math.max(0, Math.round((Date.parse(`${lastDay}T12:00:00Z`) - Date.parse(`${first}T12:00:00Z`)) / DAY));
  return daysOf(rule, last).map((day) => {
    const start = moment(`${day}T${clock}`, rule.zone);
    return { start, end: Math.max(start, moment(`${addDays(day, nights)}T${endClock}`, rule.zone)) };
  });
}

/** Hours of one weekday, in minutes from midnight. */
export type Hours = Record<number, [number, number][]>;
const clockOf = (text: string): number | null => {
  const found = /^(\d{1,2})(?::(\d\d))?$/.exec(text.trim());
  const value = found ? Number(found[1]) * 60 + Number(found[2] ?? 0) : NaN;
  return value >= 0 && value <= 1440 ? value : null;
};
const WEEKS: Record<string, string[]> = {
  pl: ['pn', 'wt', 'śr', 'cz', 'pt', 'so', 'nd'],
  en: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
  de: ['mo', 'di', 'mi', 'do', 'fr', 'sa', 'so'],
  uk: ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд'],
  cs: ['po', 'út', 'st', 'čt', 'pá', 'so', 'ne'],
  fr: ['lu', 'ma', 'me', 'je', 've', 'sa', 'di'],
  es: ['lu', 'ma', 'mi', 'ju', 'vi', 'sa', 'do'],
  it: ['lu', 'ma', 'me', 'gi', 've', 'sa', 'do'],
};
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '');
/**
 * The number of a day, from 1 for Monday, in the language all names of the text belong to. The language
 * of the site goes first, because `so` is Saturday in Polish and Sunday in German.
 */
function daysIn(text: string, first: string): (name?: string) => number {
  const at = (week: string[], name = ''): number => week.findIndex((one) => plain(name).startsWith(plain(one))) + 1;
  const names = [...text.matchAll(/^\s*(\p{L}+)(?:\s*-\s*(\p{L}+))?/gmu)].flatMap(([, from, to]) => [from, to].filter(Boolean));
  const week = [WEEKS[first], ...Object.values(WEEKS)].find((one) => one && names.every((name) => at(one, name))) ?? WEEKS.pl;
  return (name) => (name ? at(week, name) : 0);
}
/**
 * Reads lines such as `mon-fri 9:00-13:00, 14:00-17:00`, also with names of days in every language of the panel.
 * What is not named is free time. Where `overnight` is allowed, hours such as 18:00-2:00 end on the
 * next day and their end goes past 1440 minutes.
 */
export function readHours(text: string, first = mainLanguage(), overnight = false): Hours {
  const hours: Hours = {};
  const at = daysIn(text.toLowerCase(), first);
  for (const line of text
    .toLowerCase()
    .split('\n')
    .map((one) => one.trim())
    .filter(Boolean)) {
    const found = /^([\p{L}]+)(?:\s*-\s*([\p{L}]+))?\s*:?\s+(.+)$/u.exec(line);
    const [from, to] = [at(found?.[1]), found?.[2] ? at(found[2]) : at(found?.[1])];
    const spans = (found?.[3] ?? '').split(/[,;]/).map((part) => part.split('-').map(clockOf)) as [number, number][];
    if (overnight) for (const one of spans) if (one.length === 2 && one[1] !== null && one[0] !== null && one[1] < one[0]) one[1] += 1440;
    if (
      !found ||
      !from ||
      !to ||
      to < from ||
      spans.some((one) => one.length !== 2 || one[0] === null || one[1] === null || one[1] <= one[0])
    )
      throw new Error('Godziny wpisz tak: pn-pt 9:00-13:00, 14:00-17:00. Każdy zakres dni w osobnej linii.');
    for (let day = from; day <= to; day++) hours[day] = [...(hours[day] ?? []), ...spans].sort((a, b) => a[0] - b[0]);
  }
  return hours;
}
const clock = (value: number): string =>
  `${value > 1440 ? Math.floor(value / 60) - 24 : Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
/** Hours as text, with days that are the same put together. */
export function hoursText(hours: Hours, language = mainLanguage()): string {
  const names = WEEKS[language] ?? WEEKS.en;
  const lines: { from: number; to: number; text: string }[] = [];
  for (let day = 1; day <= 7; day++) {
    const text = (hours[day] ?? []).map(([from, to]) => `${clock(from)}-${clock(to)}`).join(', ');
    const last = lines.at(-1);
    if (text && last?.text === text && last.to === day - 1) last.to = day;
    else if (text) lines.push({ from: day, to: day, text });
  }
  return lines.map(({ from, to, text }) => `${names[from - 1]}${to > from ? `-${names[to - 1]}` : ''} ${text}`).join('\n');
}
/** Reads days and ranges of days off, one in a line. */
export function readDays(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\n,;]+/)
        .map((one) => one.trim())
        .filter(Boolean)
        .flatMap((one) => {
          const [, from = '', to = from] = /^(\d{4}-\d\d-\d\d)(?:\s*(?:-|do|\.\.)\s*(\d{4}-\d\d-\d\d))?$/.exec(one) ?? [];
          if (!from || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to)) || to < from)
            throw new Error('Dni wpisz tak: 2027-05-01 albo 2027-07-01 do 2027-07-14, każdy w osobnej linii.');
          const days: string[] = [];
          for (let day = from; day <= to && days.length < 1000; day = addDays(day, 1)) days.push(day);
          return days;
        }),
    ),
  ].sort();
}
