/** Counts chosen photographs and keeps the choice while somebody goes through hundreds of them. */
export {};
for (const form of document.querySelectorAll<HTMLFormElement>('form[data-plugin=proofs]')) {
  const said = form.querySelector<HTMLElement>('[data-count]');
  if (!said) continue;
  const words = JSON.parse(form.dataset.words!) as Record<'count' | 'of' | 'extra' | 'kept' | 'lost', string>;
  const [limit, over] = [Number(form.dataset.limit), form.dataset.over ? Number(form.dataset.over) : null];
  const put = (text: string, values: Record<string, string | number>): string =>
    text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));
  const count = (more = ''): void => {
    const chosen = form.querySelectorAll('[name=photo]:checked').length;
    const above = limit ? Math.max(0, chosen - limit) : 0;
    said.textContent = [
      put(limit ? words.of : words.count, { count: chosen, limit }),
      above && over !== null
        ? put(words.extra, {
            count: above,
            amount: new Intl.NumberFormat(form.dataset.language, { style: 'currency', currency: 'PLN' }).format((above * over) / 100),
          })
        : '',
      more,
    ]
      .filter(Boolean)
      .join('. ');
  };
  let timer = 0;
  form.addEventListener('input', () => {
    count();
    clearTimeout(timer);
    timer = window.setTimeout(async () => {
      const body = new FormData(form);
      body.set('do', 'save');
      const answer = await fetch(form.action, { method: 'POST', body, headers: { Accept: 'application/json' } }).catch(() => null);
      count(answer?.ok ? words.kept : words.lost);
    }, 900);
  });
  form.addEventListener('submit', () => clearTimeout(timer));
  count();
}
