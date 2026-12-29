/** Buttons that need the browser: one that copies the address and one that opens the list of the device. */
export function start(box: HTMLElement): void {
  const { title = document.title, url = location.href.split(/[?#]/)[0], done = '' } = box.dataset;
  const [copy, more] = [
    box.querySelector<HTMLButtonElement>('[data-share=copy]'),
    box.querySelector<HTMLButtonElement>('[data-share=more]'),
  ];
  if (copy && navigator.clipboard?.writeText) {
    const label = copy.textContent;
    let back = 0;
    copy.hidden = false;
    copy.setAttribute('aria-live', 'polite');
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        // The person has refused, so nothing is said to be copied.
        return;
      }
      copy.textContent = done;
      clearTimeout(back);
      back = window.setTimeout(() => {
        copy.textContent = label;
      }, 2000);
    });
  }
  if (more && navigator.share) {
    more.hidden = false;
    // Closing the list of the device without a choice counts as an error for the browser and is none.
    more.addEventListener('click', () => void navigator.share({ title, url }).catch(() => undefined));
  }
}
