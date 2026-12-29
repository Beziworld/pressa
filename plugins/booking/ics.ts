import { addDays, DAY, iso, isZone, local, moment, spansOf, type Rule, type Span } from './time';

export interface CalendarItem {
  uid: string;
  start: string;
  end: string;
  title: string;
  place?: string;
  about?: string;
  url?: string;
  cancelled?: boolean;
  /** Whole days, given as `2027-05-01`; the last one is not taken any more. */ whole?: boolean;
  changed?: string;
}
const escape = (text: string): string =>
  text
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/([,;])/g, '\\$1');
const dayStamp = (day: string): string => `;VALUE=DATE:${day.replace(/-/g, '')}`;
const stamp = (at: string): string => `${new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
/** Lines longer than 75 bytes go on in the next one, which starts with a space. */
function fold(line: string): string {
  const parts: string[] = [];
  let [part, size] = ['', 0];
  for (const letter of line) {
    const bytes = Buffer.byteLength(letter);
    if (size + bytes > (parts.length ? 74 : 75)) {
      parts.push(part);
      [part, size] = ['', 0];
    }
    part += letter;
    size += bytes;
  }
  return [...parts, part].join('\r\n ');
}
/** A calendar in the format every phone reads. Every date stands on its own in UTC, so no program can count a repetition differently. */
export function calendar(name: string, items: CalendarItem[]): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Pressa//Booking//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escape(name)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const one of items)
    lines.push(
      'BEGIN:VEVENT',
      `UID:${one.uid}`,
      `DTSTAMP:${stamp(one.changed ?? one.start)}`,
      `DTSTART${one.whole ? dayStamp(one.start) : `:${stamp(one.start)}`}`,
      `DTEND${one.whole ? dayStamp(one.end) : `:${stamp(one.end)}`}`,
      `SUMMARY:${escape(one.title)}`,
      ...(one.place ? [`LOCATION:${escape(one.place)}`] : []),
      ...(one.about ? [`DESCRIPTION:${escape(one.about)}`] : []),
      ...(one.url ? [`URL:${one.url}`] : []),
      ...(one.cancelled ? ['STATUS:CANCELLED'] : []),
      'END:VEVENT',
    );
  return `${[...lines, 'END:VCALENDAR'].map(fold).join('\r\n')}\r\n`;
}

const DAYS: Record<string, number> = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 7 };
const FREQ: Record<string, Rule['repeat']> = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' };
interface Line {
  name: string;
  params: Record<string, string>;
  value: string;
}
function readLine(text: string): Line {
  const at = /^((?:[^":]|"[^"]*")*):([\s\S]*)$/.exec(text);
  const [name = '', ...params] = (at?.[1] ?? '').split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  return {
    name: name.toUpperCase(),
    params: Object.fromEntries(
      params.map((part) => {
        const [key, value = ''] = part.split('=');
        return [key.toUpperCase(), value.replace(/^"|"$/g, '')];
      }),
    ),
    value: at?.[2] ?? '',
  };
}
/** Local text of a moment in a calendar, with its zone. Outlook writes names of zones that only Windows knows, so an unknown one counts as the zone of the site. */
function read(line: Line, home: string): { text: string; zone: string; whole: boolean } | null {
  const found = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d{0,2}(Z?))?$/.exec(line.value.trim());
  if (!found) return null;
  const [, year, month, day, hour = '00', minute = '00', utc] = found;
  return {
    text: `${year}-${month}-${day}T${hour}:${minute}`,
    zone: utc ? 'UTC' : isZone(line.params.TZID ?? '') ? line.params.TZID : home,
    whole: !found[4],
  };
}
/** Stretches of time taken in a calendar, between two moments. Free, cancelled and declined ones do not count, and neither do events whose name ends with `own`. */
export function busyIn(source: string, home: string, from: number, to: number, own = ''): Span[] {
  const lines = source.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  interface Item {
    lines: Line[];
    uid: string;
    again?: string;
  }
  const items: Item[] = [];
  let current: Line[] | null = null;
  let depth = 0;
  for (const text of lines) {
    if (text === 'BEGIN:VEVENT') {
      current = [];
      depth = 0;
    } else if (text === 'END:VEVENT' && current) {
      items.push({
        lines: current,
        uid: current.find((one) => one.name === 'UID')?.value ?? '',
        again: current.find((one) => one.name === 'RECURRENCE-ID')?.value,
      });
      current = null;
    } else if (current) {
      if (text.startsWith('BEGIN:')) depth++;
      else if (text.startsWith('END:')) depth--;
      else if (!depth && items.length < 20_000) current.push(readLine(text));
    }
  }
  // One date of a series that was changed replaces the date it had.
  const changed = new Map<string, Set<number>>();
  for (const item of items) {
    const line = item.lines.find((one) => one.name === 'RECURRENCE-ID');
    const at = line && read(line, home);
    if (at) changed.set(item.uid, (changed.get(item.uid) ?? new Set()).add(moment(at.text, at.zone)));
  }
  const busy: Span[] = [];
  for (const item of items) {
    const get = (name: string): Line | undefined => item.lines.find((one) => one.name === name);
    if (own && item.uid.endsWith(own)) continue;
    if (get('TRANSP')?.value === 'TRANSPARENT' || get('STATUS')?.value === 'CANCELLED') continue;
    const start = get('DTSTART') && read(get('DTSTART')!, home);
    if (!start) continue;
    let end = get('DTEND') && read(get('DTEND')!, home);
    if (!end) {
      const [, days = 0, hours = 0, minutes = 0] = (
        /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(get('DURATION')?.value ?? '') ?? []
      ).map(Number);
      const length = ((days || 0) * 1440 + (hours || 0) * 60 + (minutes || 0)) * 6e4 || (start.whole ? DAY : 0);
      end = { text: local(moment(start.text, start.zone) + length, start.zone), zone: start.zone, whole: start.whole };
    }
    const rule = Object.fromEntries(
      (get('RRULE')?.value ?? '')
        .split(';')
        .filter(Boolean)
        .map((part) => part.split('=')),
    );
    const inZone = end.zone === start.zone ? end.text : local(moment(end.text, end.zone), start.zone);
    // One weekday of a month is written as `-1FR`, or as `FR` with its place given apart.
    const nth = /^([+-]?\d)?([A-Z]{2})$/.exec(rule.BYDAY ?? '');
    const place = Number(nth?.[1] ?? rule.BYSETPOS ?? 0);
    const except = new Set(
      item.lines
        .filter((one) => one.name === 'EXDATE')
        .flatMap((one) =>
          one.value.split(',').map((value) => {
            const at = read({ ...one, value }, home);
            return at ? moment(at.text, at.zone) : 0;
          }),
        ),
    );
    const until = rule.UNTIL ? read({ name: '', params: {}, value: rule.UNTIL }, start.zone) : null;
    const spans = spansOf(
      {
        start: start.text,
        end: inZone < start.text ? start.text : inZone,
        zone: start.zone,
        repeat: FREQ[rule.FREQ] ?? '',
        every: Number(rule.INTERVAL) || 1,
        days:
          rule.FREQ === 'WEEKLY'
            ? String(rule.BYDAY ?? '')
                .split(',')
                .map((day) => DAYS[day])
                .filter(Boolean)
            : [],
        by: nth && place ? 'weekday' : 'date',
        ...(nth && place < 0 ? { back: -place } : {}),
        until: until ? local(moment(until.text, until.zone), start.zone).slice(0, 10) : '',
        count: Number(rule.COUNT) || 0,
        skip: [],
        extra: [],
      },
      addDays(iso(to).slice(0, 10), 1),
    );
    for (const span of spans)
      if (span.end > from && span.start < to && !except.has(span.start) && (item.again || !changed.get(item.uid)?.has(span.start)))
        busy.push(span);
  }
  return busy.sort((a, b) => a.start - b.start);
}
