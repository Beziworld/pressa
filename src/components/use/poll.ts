/** Votes without leaving the page, and shows the results to somebody who has voted before. */
const base = document.documentElement.dataset.base ?? '';
export function start(box: HTMLElement): void {
  const put = async (response: Response): Promise<void> => {
    if (response.ok) box.innerHTML = await response.text();
  };
  void fetch(`${base}/pressa/poll?${new URLSearchParams({ id: box.dataset.poll!, back: location.pathname })}`)
    .then(put)
    .catch(() => undefined);
  box.setAttribute('aria-live', 'polite');
  box.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    form.querySelector('button')!.disabled = true;
    void fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'text/x-poll' } })
      .then(put)
      .catch(() => form.submit());
  });
}
