/** Closes an open point of a picture with Escape or with a click beside it; opening one needs no script. */
export function start(box: HTMLElement): void {
  const open = (): HTMLDetailsElement | null => box.querySelector('details[open]');
  box.addEventListener('keydown', (event) => {
    const point = open();
    if (event.key !== 'Escape' || !point) return;
    event.stopPropagation();
    point.open = false;
    point.querySelector('summary')!.focus();
  });
  document.addEventListener('click', (event) => {
    const point = open();
    if (point && !point.contains(event.target as Node)) point.open = false;
  });
}
