/** A row of pictures that moves with buttons, arrow keys or a finger. Without this script it is a row that can be scrolled. */
export function start(box: HTMLElement): void {
  const words = JSON.parse(box.dataset.words ?? '{}') as Record<'before' | 'after' | 'name', string>;
  const items = [...box.children] as HTMLElement[];
  if (items.length < 2) return;
  box.tabIndex = 0;
  box.setAttribute('role', 'region');
  box.setAttribute('aria-roledescription', 'carousel');
  box.setAttribute('aria-label', words.name);
  items.forEach((item, index) => {
    if (!item.hasAttribute('aria-label') && item.tagName === 'FIGURE') item.setAttribute('aria-label', `${index + 1} / ${items.length}`);
  });
  const bar = document.createElement('div');
  bar.className = 'slider-bar';
  const count = document.createElement('span');
  count.setAttribute('aria-live', 'polite');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const at = (): number => {
    const middle = box.scrollLeft + box.clientWidth / 2;
    return items.reduce(
      (best, item, index) =>
        Math.abs(item.offsetLeft - box.offsetLeft + item.offsetWidth / 2 - middle) <
        Math.abs(items[best].offsetLeft - box.offsetLeft + items[best].offsetWidth / 2 - middle)
          ? index
          : best,
      0,
    );
  };
  const go = (to: number): void => {
    const item = items[Math.max(0, Math.min(items.length - 1, to))];
    box.scrollTo({
      left: item.offsetLeft - box.offsetLeft - (box.clientWidth - item.offsetWidth) / 2,
      behavior: calm.matches ? 'auto' : 'smooth',
    });
  };
  const button = (label: string, text: string, by: number): HTMLButtonElement => {
    const one = Object.assign(document.createElement('button'), { type: 'button', textContent: text });
    one.setAttribute('aria-label', label);
    one.addEventListener('click', () => go(at() + by));
    return one;
  };
  const [before, after] = [button(words.before, '←', -1), button(words.after, '→', 1)];
  const show = (): void => {
    const now = at();
    count.textContent = `${now + 1} / ${items.length}`;
    before.disabled = now === 0;
    after.disabled = now === items.length - 1;
  };
  bar.append(before, count, after);
  box.after(bar);
  box.addEventListener('keydown', (event) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (by) {
      event.preventDefault();
      go(at() + by);
    } else if (event.key === 'Home') {
      event.preventDefault();
      go(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      go(items.length - 1);
    }
  });
  let waiting = 0;
  box.addEventListener(
    'scroll',
    () => {
      clearTimeout(waiting);
      waiting = window.setTimeout(show, 90);
    },
    { passive: true },
  );
  show();
}
