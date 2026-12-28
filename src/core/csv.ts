/** Reads and writes sheets in the CSV format. */
export function decodeText(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  // Excel in Poland still saves sheets in the encoding of Windows.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1250').decode(bytes);
  }
}
/** The sign between cells is the one that divides the first line into most parts. */
export function delimiterOf(text: string): string {
  let quoted = false;
  const counts = new Map([
    [';', 0],
    [',', 0],
    ['\t', 0],
    ['|', 0],
  ]);
  for (const sign of text.replace(/^\uFEFF/, '')) {
    if (sign === '"') quoted = !quoted;
    else if (sign === '\n' && !quoted) break;
    else if (!quoted && counts.has(sign)) counts.set(sign, counts.get(sign)! + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}
/** Every row as a list of cells; a cell in quotes may hold the delimiter and line breaks. */
export function parseCsv(text: string, delimiter = delimiterOf(text)): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let at = 0;
  const end = (): void => {
    if (row.length > 1 || row[0]?.trim()) rows.push(row);
    row = [];
  };
  while (at < source.length) {
    let cell = '';
    if (source[at] === '"') {
      at++;
      for (;;) {
        const next = source.indexOf('"', at);
        if (next < 0) {
          cell += source.slice(at);
          at = source.length;
          break;
        }
        cell += source.slice(at, next);
        at = next + 1;
        if (source[at] !== '"') break;
        cell += '"';
        at++;
      }
    }
    let stop = at;
    while (stop < source.length && source[stop] !== delimiter && source[stop] !== '\n') stop++;
    cell += source.slice(at, stop).replace(/\r$/, '');
    row.push(cell);
    at = stop + 1;
    if (stop >= source.length || source[stop] === '\n') end();
    else if (at >= source.length) {
      row.push('');
      end();
    }
  }
  return rows;
}
/** A cell that begins like a formula gets an apostrophe, so a sheet never runs what somebody has typed; the import takes it away. */
const cell = (value: string): string => {
  const safe = /^[=+\-@\t\r]/.test(value) && !/^[+-]?[\d\s.,]+$/.test(value) ? `'${value}` : value;
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const csvLine = (row: string[]): string => `${row.map(cell).join(';')}\r\n`;
export const withoutGuard = (value: string): string => value.replace(/^'(?=[=+\-@\t\r])/, '');
