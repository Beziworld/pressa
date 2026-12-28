/** Puts the player or the map in the place of its picture after a click. */
export function start(element: HTMLElement): void {
  const link = element.querySelector<HTMLAnchorElement>('.frame-open')!;
  link.setAttribute('role', 'button');
  const open = (event: Event): void => {
    event.preventDefault();
    const frame = document.createElement('iframe');
    const source = new URL(element.dataset.src!);
    if (element.classList.contains('is-film')) source.searchParams.set('autoplay', '1');
    Object.assign(frame, {
      src: source.href,
      title: element.dataset.title ?? '',
      allowFullscreen: true,
      allow: 'autoplay; fullscreen; picture-in-picture; encrypted-media',
    });
    element.replaceWith(frame);
    frame.focus();
  };
  link.addEventListener('click', open);
  link.addEventListener('keydown', (event) => {
    if (event.key === ' ') open(event);
  });
}
