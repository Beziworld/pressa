/** Numbers count up when they come into view. The final text is in the page from the start, and people who asked for less motion see only that. */
export function start(box: HTMLElement): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const seen = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        seen.unobserve(target);
        const text = target.textContent ?? '';
        const found = /\d[\d\s\u00a0.,]*/.exec(text)?.[0].trimEnd();
        const end = Number(found?.replace(/[\s\u00a0]/g, '').replace(',', '.'));
        if (!found || !Number.isFinite(end) || end === 0) continue;
        const places = /[.,](\d+)$/.exec(found)?.[1].length ?? 0;
        const begin = performance.now();
        // The changing digits are for the eyes only.
        const shown = Object.assign(document.createElement('span'), { ariaHidden: 'true' });
        const real = Object.assign(document.createElement('span'), { className: 'visually-hidden', textContent: text });
        target.replaceChildren(shown, real);
        const step = (now: number): void => {
          const share = Math.min(1, (now - begin) / 1100);
          const value = end * (1 - (1 - share) ** 3);
          shown.textContent =
            share === 1
              ? text
              : text.replace(
                  found,
                  value.toLocaleString(document.documentElement.lang, { minimumFractionDigits: places, maximumFractionDigits: places }),
                );
          if (share < 1) requestAnimationFrame(step);
          else target.replaceChildren(text);
        };
        requestAnimationFrame(step);
      }
    },
    { threshold: 0.4 },
  );
  box.querySelectorAll('dd').forEach((item) => seen.observe(item));
}
