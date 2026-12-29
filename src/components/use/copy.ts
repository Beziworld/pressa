/** A button that copies a piece of code. Where the browser does not let a page write to the clipboard, there is none. */
export function start(code: HTMLElement): void {
  if (!navigator.clipboard?.writeText) return;
  const words = JSON.parse(code.dataset.copy ?? '{}') as Record<'copy' | 'done', string>;
  const box = document.createElement('div');
  // The box takes the place of the code, so it takes over how wide the code may be.
  box.className = ['code-box', ...[...code.classList].filter((name) => /^is-(?:wide|full)$/.test(name))].join(' ');
  const button = Object.assign(document.createElement('button'), { type: 'button', textContent: words.copy });
  button.setAttribute('aria-live', 'polite');
  let back = 0;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText((code.querySelector('code') ?? code).textContent ?? '');
    } catch {
      // The person has refused, so nothing is said to be copied.
      return;
    }
    button.textContent = words.done;
    clearTimeout(back);
    back = window.setTimeout(() => {
      button.textContent = words.copy;
    }, 2000);
  });
  code.before(box);
  box.append(code, button);
}
