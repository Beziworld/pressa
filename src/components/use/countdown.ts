/** Counts down to a moment. Without it the block says the date, and people who listen to the page hear only that. */
const UNITS = [
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
] as const;
export function start(box: HTMLElement): void {
  const end = Date.parse(box.dataset.until ?? '');
  const clock = box.querySelector<HTMLElement>('.countdown-clock');
  if (!clock || !Number.isFinite(end)) return;
  const cells = UNITS.map(([unit]) => {
    const [value, name, cell] = [document.createElement('b'), document.createElement('span'), document.createElement('div')];
    cell.append(value, name);
    // The browser knows how each language says one day, two days and five days.
    const words = new Intl.NumberFormat(document.documentElement.lang, { style: 'unit', unit, unitDisplay: 'long' });
    return { value, name, cell, words };
  });
  const tick = (): void => {
    let left = Math.ceil((end - Date.now()) / 1000);
    if (left <= 0) {
      clearInterval(timer);
      box.classList.add('is-over');
      box.querySelector<HTMLElement>('.countdown-left')!.hidden = true;
      box.querySelector<HTMLElement>('.countdown-done')?.removeAttribute('hidden');
      return;
    }
    UNITS.forEach(([, seconds], index) => {
      const { value, name, words } = cells[index];
      const count = Math.floor(left / seconds);
      left -= count * seconds;
      const pieces = words.formatToParts(count);
      value.textContent = pieces
        .filter((piece) => piece.type !== 'unit' && piece.type !== 'literal')
        .map((piece) => piece.value)
        .join('');
      name.textContent = pieces.find((piece) => piece.type === 'unit')?.value ?? '';
    });
  };
  clock.replaceChildren(...cells.map(({ cell }) => cell));
  const timer = setInterval(tick, 1000);
  tick();
}
