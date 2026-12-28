/** Puts the bubble of the tour next to the thing it is about. When that is not on the screen, the bubble stands in the corner and still says its sentence. */
export function startTour(bubble: HTMLElement): void {
  const find = (): HTMLElement | null =>
    [...document.querySelectorAll<HTMLElement>(bubble.dataset.tour!)].find((item) => item.offsetWidth > 0) ?? null;
  const place = (): void => {
    const target = find();
    document.querySelectorAll('.tour-at').forEach((item) => {
      if (item !== target) item.classList.remove('tour-at');
    });
    bubble.classList.toggle('is-loose', !target || innerWidth < 700);
    if (!target) return;
    target.classList.add('tour-at');
    if (innerWidth < 700) return;
    const box = target.getBoundingClientRect();
    const [width, height] = [bubble.offsetWidth, bubble.offsetHeight];
    const below = box.bottom + height + 16 < innerHeight || box.top < height + 16;
    bubble.style.left = `${Math.max(12, Math.min(innerWidth - width - 12, box.left))}px`;
    bubble.style.top = `${Math.max(12, Math.min(innerHeight - height - 12, below ? box.bottom + 14 : box.top - height - 14))}px`;
  };
  find()?.scrollIntoView({ block: 'center' });
  place();
  addEventListener('resize', place);
  addEventListener('scroll', place, { passive: true, capture: true });
  // The editor draws its tools a moment after the page.
  for (const wait of [300, 900, 1800]) setTimeout(place, wait);
  bubble.querySelector<HTMLElement>('h2')!.focus({ preventScroll: true });
}
