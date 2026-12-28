/** Two pictures, one over the other, with a handle that uncovers the first. Without this script they stand side by side. */
export function start(box: HTMLElement): void {
  const pictures = [...box.querySelectorAll('img')];
  if (pictures.length < 2) return;
  const words = JSON.parse(box.dataset.words ?? '{}') as Record<'handle', string>;
  const input = Object.assign(document.createElement('input'), { type: 'range', min: '0', max: '100', value: '50' });
  input.setAttribute('aria-label', words.handle);
  const show = (): void => {
    box.style.setProperty('--at', `${input.value}%`);
    input.setAttribute('aria-valuetext', `${input.value}%`);
  };
  input.addEventListener('input', show);
  box.classList.add('is-ready');
  box.append(input);
  show();
}
