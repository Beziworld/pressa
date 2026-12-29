/** Articles that may help, shown while somebody is still writing, and answers of the assistant without leaving the page. */
export {};
const later = (work: () => void, wait: number): (() => void) => {
  let timer = 0;
  return () => {
    clearTimeout(timer);
    timer = window.setTimeout(work, wait);
  };
};
for (const form of document.querySelectorAll<HTMLFormElement>('[data-hd-suggest]')) {
  const field = form.querySelector<HTMLInputElement>('[name=hd], [name=subject]');
  const list = form.querySelector<HTMLUListElement>('.hd-found');
  if (!field || !list) continue;
  let last = '';
  field.addEventListener(
    'input',
    later(() => {
      const question = field.value.trim();
      if (question === last) return;
      last = question;
      if (question.length < 3) {
        list.replaceChildren();
        return;
      }
      void fetch(
        `${document.documentElement.dataset.base ?? ''}/pressa/support/suggest?q=${encodeURIComponent(question)}&language=${document.documentElement.lang}`,
      )
        .then((answer) => (answer.ok ? answer.json() : { items: [] }))
        .then(({ items }: { items: { title: string; url: string }[] }) => {
          if (question !== last) return;
          list.replaceChildren(
            ...(items.length && list.dataset.title
              ? [Object.assign(document.createElement('li'), { className: 'hd-found-title', textContent: list.dataset.title })]
              : []),
            ...items.map((item) => {
              const row = document.createElement('li');
              const link = Object.assign(document.createElement('a'), { href: item.url, textContent: item.title });
              if (list.dataset.title) link.target = '_blank';
              row.append(link);
              return row;
            }),
          );
        })
        .catch(() => undefined);
    }, 350),
  );
}
for (const form of document.querySelectorAll<HTMLFormElement>('[data-hd-ask]'))
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const [button, box] = [form.querySelector('button')!, form.querySelector<HTMLElement>('.hd-answer')!];
    button.disabled = true;
    box.setAttribute('aria-busy', 'true');
    void fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } })
      .then((answer) => answer.json())
      .then(({ text, sources = [], more = '' }: { text: string; sources?: { title: string; url: string }[]; more?: string }) => {
        const words = text
          .split('\n')
          .filter(Boolean)
          .map((line) => Object.assign(document.createElement('p'), { textContent: line }));
        const list = document.createElement('ul');
        for (const source of sources) {
          const row = document.createElement('li');
          row.append(Object.assign(document.createElement('a'), { href: source.url, textContent: source.title }));
          list.append(row);
        }
        box.replaceChildren(...words, ...(sources.length ? [Object.assign(document.createElement('p'), { textContent: more }), list] : []));
      })
      .catch(() => undefined)
      .finally(() => {
        button.disabled = false;
        box.removeAttribute('aria-busy');
      });
  });
