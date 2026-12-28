import { language, t } from './i18n.ts';
import { escapeHtml } from './util.ts';

/** Charts drawn on the server from the cells of a table. The table itself stays below, for screen readers and everybody who wants the numbers. */
export type ChartKind = 'bar' | 'line' | 'pie';
export interface Data {
  head: string[];
  rows: { name: string; values: (number | null)[]; shown: string[] }[];
}
const MOST = 8;
const read = (text: string): number | null => {
  const tidy = text
    .replace(/[\s\u00a0\u202f%]|zł|PLN|EUR|€|\$/g, '')
    .replace(/^([+-]?[\d.]+),(\d+)$/, (_, whole, part) => `${whole.replace(/\./g, '')}.${part}`);
  return /^[+-]?\d+(\.\d+)?$/.test(tidy) ? Number(tidy) : null;
};
/** The first row names the series and the first column the things compared. */
export function dataOf(cells: string[][]): Data | null {
  const [head = [], ...rows] = cells;
  const data = {
    head: head.slice(1, MOST + 1),
    rows: rows
      .filter((row) => row[0]?.trim())
      .slice(0, 60)
      .map(([name, ...values]) => ({ name, values: values.slice(0, MOST).map(read), shown: values.slice(0, MOST) })),
  };
  return data.head.length && data.rows.some((row) => row.values.some((value) => value !== null)) ? data : null;
}
const nice = (value: number): number => {
  const power = 10 ** Math.floor(Math.log10(value || 1));
  return [1, 2, 2.5, 5, 10].map((step) => step * power).find((step) => step >= value) ?? value;
};
const n = (value: number): string => String(Math.round(value * 10) / 10);
const words = (value: number): string =>
  new Intl.NumberFormat(language(), { maximumFractionDigits: 2, notation: Math.abs(value) >= 1e6 ? 'compact' : 'standard' }).format(value);
const [HIGH, LEFT, BOTTOM, TOP] = [340, 58, 34, 14];
const cut = (text: string, most: number): string => ([...text].length > most ? `${[...text].slice(0, most - 1).join('')}…` : text);

export function chartHtml(kind: ChartKind, data: Data): string {
  const label = `${{ bar: t('Wykres słupkowy'), line: t('Wykres liniowy'), pie: t('Wykres kołowy') }[kind]}: ${data.head.join(', ')}. ${t('Liczby są w tabeli pod wykresem.')}`;
  const many = kind !== 'pie' && data.head.length > 1;
  const legend = many
    ? `<ul class="chart-legend">${data.head.map((name, index) => `<li><i class="c${index + 1}"></i>${escapeHtml(name)}</li>`).join('')}</ul>`
    : '';
  return `${legend}${kind === 'pie' ? pie(data, label) : `${axes(kind, data, label, 720)}${axes(kind, data, label, 380)}`}`;
}
/** Drawn twice, for a wide and a narrow screen, because letters of one drawing would be too small on a phone. Styles show one of them. */
function axes(kind: 'bar' | 'line', { head, rows }: Data, label: string, WIDE: number): string {
  const all = rows.flatMap((row) => row.values).filter((value): value is number => value !== null);
  const [low, high] = [Math.min(0, ...all), Math.max(0, ...all)];
  const step = nice((high - low || 1) / 4);
  const [from, to] = [Math.floor(low / step) * step, Math.ceil(high / step) * step || step];
  const y = (value: number): number => TOP + (HIGH - TOP - BOTTOM) * (1 - (value - from) / (to - from));
  const band = (WIDE - LEFT - 8) / rows.length;
  const middle = (index: number): number => LEFT + band * (index + 0.5);
  const grid = Array.from({ length: Math.round((to - from) / step) + 1 }, (_, index) => from + index * step)
    .map(
      (value) =>
        `<line class="grid${Math.abs(value) < step / 1e6 ? ' zero' : ''}" x1="${LEFT}" x2="${WIDE - 8}" y1="${n(y(value))}" y2="${n(y(value))}"/><text x="${LEFT - 9}" y="${n(y(value) + 4)}" text-anchor="end">${words(value)}</text>`,
    )
    .join('');
  // With many names only every second, third or later one is written, so they never run into each other.
  const every = Math.ceil(
    rows.length /
      Math.max(1, Math.floor((WIDE - LEFT) / Math.min(120, 8 * Math.max(...rows.map((row) => Math.min(14, row.name.length))) + 14))),
  );
  const names = rows
    .map((row, index) =>
      index % every ? '' : `<text x="${n(middle(index))}" y="${HIGH - 10}" text-anchor="middle">${escapeHtml(cut(row.name, 14))}</text>`,
    )
    .join('');
  const tip = (row: Data['rows'][number], series: number): string =>
    `<title>${escapeHtml(`${row.name}${head.length > 1 ? `, ${head[series]}` : ''}: ${row.shown[series]}`)}</title>`;
  let marks = '';
  if (kind === 'bar') {
    const width = Math.min(46, (band * 0.74) / head.length);
    marks = rows
      .map((row, index) =>
        row.values
          .map((value, series) => {
            if (value === null) return '';
            const [x, end, zero] = [middle(index) - (width * head.length) / 2 + width * series + 1, y(value), y(0)];
            const [w, r, up] = [Math.max(1, width - 2), Math.min(4, Math.abs(end - zero), width / 2 - 1), value >= 0 ? 1 : -1];
            return `<path class="c${series + 1}" d="M${n(x)} ${n(zero)}V${n(end + r * up)}q0 ${n(-r * up)} ${n(r)} ${n(-r * up)}H${n(x + w - r)}q${n(r)} 0 ${n(r)} ${n(r * up)}V${n(zero)}Z">${tip(row, series)}</path>`;
          })
          .join(''),
      )
      .join('');
    if (head.length === 1 && rows.length <= WIDE / 60)
      marks += rows
        .map((row, index) =>
          row.values[0] === null
            ? ''
            : `<text class="value" x="${n(middle(index))}" y="${n(y(row.values[0]) + (row.values[0] < 0 ? 16 : -6))}" text-anchor="middle">${escapeHtml(cut(row.shown[0].trim(), 12))}</text>`,
        )
        .join('');
  } else {
    marks = head
      .map((_, series) => {
        // A missing number breaks the line instead of pretending that it was zero.
        let open = false;
        const path = rows
          .map((row, index) => {
            const value = row.values[series];
            if (value === null || value === undefined) {
              open = false;
              return '';
            }
            const mark = `${open ? 'L' : 'M'}${n(middle(index))} ${n(y(value))}`;
            open = true;
            return mark;
          })
          .join('');
        return `<path class="line c${series + 1}" d="${path}"/>${rows
          .map((row, index) => {
            const value = row.values[series];
            return value === null || value === undefined
              ? ''
              : `<circle class="c${series + 1}" cx="${n(middle(index))}" cy="${n(y(value))}" r="${rows.length > 24 ? 2 : 4}">${tip(row, series)}</circle>`;
          })
          .join('')}`;
      })
      .join('');
  }
  return `<svg class="chart is-${WIDE > 500 ? 'broad' : 'narrow'}" viewBox="0 0 ${WIDE} ${HIGH}" role="img" aria-label="${escapeHtml(label)}">${grid}${names}${marks}</svg>`;
}
function pie({ rows }: Data, label: string): string {
  const parts = rows
    .map((row) => ({ name: row.name, value: Math.max(0, row.values[0] ?? 0) }))
    .filter((part) => part.value > 0)
    .sort((a, b) => b.value - a.value);
  // More than six parts cannot be told apart, so the smallest ones stand together.
  const shown =
    parts.length > 6
      ? [...parts.slice(0, 5), { name: t('Pozostałe'), value: parts.slice(5).reduce((sum, part) => sum + part.value, 0) }]
      : parts;
  const total = shown.reduce((sum, part) => sum + part.value, 0);
  if (!total) return '';
  let at = 0;
  const point = (share: number, radius: number): string =>
    `${n(120 + radius * Math.sin(share * 2 * Math.PI))} ${n(120 - radius * Math.cos(share * 2 * Math.PI))}`;
  const share = (value: number): string =>
    new Intl.NumberFormat(language(), { style: 'percent', maximumFractionDigits: value / total < 0.1 ? 1 : 0 }).format(value / total);
  const slices = shown
    .map((part, index) => {
      const [from, to] = [at, (at += part.value / total)];
      const title = `<title>${escapeHtml(`${part.name}: ${share(part.value)}`)}</title>`;
      if (shown.length === 1) return `<circle class="ring c1" cx="120" cy="120" r="82">${title}</circle>`;
      const large = to - from > 0.5 ? 1 : 0;
      return `<path class="slice c${index + 1}" d="M${point(from, 110)}A110 110 0 ${large} 1 ${point(to, 110)}L${point(to, 62)}A62 62 0 ${large} 0 ${point(from, 62)}Z">${title}</path>`;
    })
    .join('');
  return `<div class="chart-pie"><svg class="chart" viewBox="0 0 240 240" role="img" aria-label="${escapeHtml(label)}">${slices}</svg><ul class="chart-legend">${shown.map((part, index) => `<li><i class="c${index + 1}"></i>${escapeHtml(part.name)} <b>${share(part.value)}</b></li>`).join('')}</ul></div>`;
}
