import { at } from './base';
import { t } from './t';

/** Answers longer than this are cut, because nobody reads them on a screen. */
const MOST = 20_000;
document.querySelectorAll<HTMLFormElement>('form[data-try]').forEach((form) => {
  const answer = form.querySelector<HTMLElement>('[data-answer]')!;
  const state = form.querySelector<HTMLElement>('[role="status"]')!;
  const button = form.querySelector<HTMLButtonElement>('button')!;
  button.disabled = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fields = [...form.querySelectorAll<HTMLInputElement>('input')];
    const query = new URLSearchParams();
    let path = form.dataset.try!;
    for (const { name, value, dataset } of fields)
      if (dataset.part) path = path.replace(`{${dataset.part}}`, encodeURIComponent(value.trim()));
      else if (value.trim()) query.set(name, value.trim());
    const address = at(`/api/v1${path === '/' ? '' : path}${query.size ? `?${query}` : ''}`);
    button.disabled = true;
    state.textContent = t('Pytam…');
    try {
      const started = performance.now();
      // Without cookies: the answer is exactly what any program without a key would get.
      const response = await fetch(address, { credentials: 'omit', headers: { Accept: 'application/json' } });
      const text = await response.text();
      state.textContent = `${response.status}, ${Math.round(performance.now() - started)} ms`;
      let shown = text;
      try {
        shown = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        /* An answer that is not JSON is shown as it came. */
      }
      answer.textContent = shown.length > MOST ? `${shown.slice(0, MOST)}\n…` : shown;
      answer.hidden = false;
    } catch {
      state.textContent = t('Nie udało się połączyć.');
      answer.hidden = true;
    }
    button.disabled = false;
  });
});
