/** Fills the places left for opinions and opening hours, so the page itself neither waits for them nor keeps them. */
async function fillPlace(box: HTMLElement): Promise<void> {
  const query = new URLSearchParams({ ...JSON.parse(box.dataset.google!), lang: document.documentElement.lang.slice(0, 2) });
  try {
    const response = await fetch(`${document.documentElement.dataset.base ?? ''}/pressa/google-place/show?${query}`);
    const html = response.status === 200 ? await response.text() : '';
    if (html) box.innerHTML = html;
    else if (response.ok) box.remove();
  } catch {
    // The link to Google that stands here stays.
  }
  box.removeAttribute('aria-busy');
}
const placeWatch = new IntersectionObserver(
  (entries) => {
    for (const entry of entries)
      if (entry.isIntersecting) {
        placeWatch.unobserve(entry.target);
        void fillPlace(entry.target as HTMLElement);
      }
  },
  { rootMargin: '400px' },
);
document.querySelectorAll<HTMLElement>('[data-google]').forEach((box) => placeWatch.observe(box));
