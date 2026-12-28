/** Lets people sort a table by a column. Buttons go into the headings, so it works with a keyboard and a screen reader says the order. */
const value = (cell: Element | undefined): string | number => {
  const text = cell?.textContent?.trim() ?? '';
  const tidy = text.replace(/[\s\u00a0%]|zł|€|\$/g, '').replace(',', '.');
  const date = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
  return date ? Number(date[3]) * 1e4 + Number(date[2]) * 100 + Number(date[1]) : /^[+-]?\d+(\.\d+)?$/.test(tidy) ? Number(tidy) : text;
};
export function start(box: HTMLElement): void {
  const table = box.querySelector('table');
  const head = table?.rows[0];
  if (
    !table ||
    !head ||
    head.cells[0]?.tagName !== 'TH' ||
    [...table.querySelectorAll('td, th')].some(
      (cell) =>
        (cell.hasAttribute('colspan') && cell.getAttribute('colspan') !== '1') ||
        (cell.hasAttribute('rowspan') && cell.getAttribute('rowspan') !== '1'),
    )
  )
    return;
  const words = JSON.parse(box.dataset.words ?? '{}') as Record<'sort', string>;
  [...head.cells].forEach((cell, column) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'table-sort';
    button.setAttribute('aria-label', words.sort.replace('{name}', cell.textContent?.trim() ?? ''));
    button.append(...cell.childNodes);
    cell.append(button);
    button.addEventListener('click', () => {
      const down = cell.getAttribute('aria-sort') === 'ascending';
      [...head.cells].forEach((other) => other.removeAttribute('aria-sort'));
      cell.setAttribute('aria-sort', down ? 'descending' : 'ascending');
      const rows = [...table.rows].slice(1);
      const read = new Map(rows.map((row) => [row, value(row.cells[column])]));
      rows.sort((a, b) => {
        const [x, y] = [read.get(a)!, read.get(b)!];
        const order =
          typeof x === 'number' && typeof y === 'number'
            ? x - y
            : typeof x === typeof y
              ? String(x).localeCompare(String(y), document.documentElement.lang)
              : typeof x === 'number'
                ? -1
                : 1;
        return down ? -order : order;
      });
      rows[0]?.parentElement!.append(...rows);
    });
  });
}
