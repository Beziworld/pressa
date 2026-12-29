/** Pictures that open large over the page. They work as buttons, and arrows walk through a gallery. */
type Words = Record<'open' | 'close' | 'before' | 'after', string>;
export function start(box: HTMLElement): void {
  const words = JSON.parse(box.dataset.zoom ?? '{}') as Words;
  // A picture that is a link leads where it always did.
  const pictures = [...box.querySelectorAll('img')].filter((picture) => !picture.closest('a'));
  pictures.forEach((picture, index) => {
    picture.tabIndex = 0;
    picture.setAttribute('role', 'button');
    picture.setAttribute('aria-label', [words.open, picture.alt].filter(Boolean).join(': '));
    picture.addEventListener('click', () => open(pictures, index, words));
    picture.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      open(pictures, index, words);
    });
  });
}
function open(pictures: HTMLImageElement[], first: number, words: Words): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'zoom-view';
  const large = document.createElement('img');
  const caption = document.createElement('p');
  const count = document.createElement('span');
  const several = pictures.length > 1;
  let now = first;
  const show = (index: number): void => {
    now = (index + pictures.length) % pictures.length;
    const picture = pictures[now];
    large.sizes = '100vw';
    large.srcset = picture.srcset;
    large.src = picture.currentSrc && !picture.srcset ? picture.currentSrc : picture.src;
    large.alt = picture.alt;
    // On a dark page the large picture is the dark one as well.
    large.toggleAttribute('data-dark', 'dark' in picture.dataset);
    large.style.setProperty('--dark', picture.style.getPropertyValue('--dark'));
    caption.textContent = picture.closest('figure')?.querySelector('figcaption')?.textContent?.trim() ?? '';
    caption.hidden = !caption.textContent;
    count.textContent = several ? `${now + 1} / ${pictures.length}` : '';
  };
  const button = (label: string, text: string, name: string, run: () => void): HTMLButtonElement => {
    const one = Object.assign(document.createElement('button'), { type: 'button', textContent: text, className: name });
    one.setAttribute('aria-label', label);
    one.addEventListener('click', run);
    return one;
  };
  count.setAttribute('aria-live', 'polite');
  dialog.append(
    large,
    caption,
    count,
    ...(several
      ? [button(words.before, '←', 'zoom-before', () => show(now - 1)), button(words.after, '→', 'zoom-after', () => show(now + 1))]
      : []),
    button(words.close, '×', 'zoom-close', () => dialog.close()),
  );
  dialog.setAttribute('aria-label', words.open);
  dialog.addEventListener('keydown', (event) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (by && several) {
      event.preventDefault();
      show(now + by);
    }
  });
  // A click beside the picture closes it, as people expect from a picture shown over a page.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    pictures[now].focus({ preventScroll: true });
  });
  show(first);
  document.body.append(dialog);
  dialog.showModal();
}
