/**
 * Scripts of blocks for visitors. A block names what it needs in `data-use`, and a page downloads
 * only that. Every block shows its content without them.
 */
const uses: Record<string, () => Promise<{ start: (element: HTMLElement) => void }>> = {
  listing: () => import('./use/listing'),
  map: () => import('./use/map'),
  hours: () => import('./use/hours'),
  table: () => import('./use/table'),
  slider: () => import('./use/slider'),
  compare: () => import('./use/compare'),
  tabs: () => import('./use/tabs'),
  counters: () => import('./use/counters'),
  poll: () => import('./use/poll'),
  quiz: () => import('./use/quiz'),
  frame: () => import('./use/frame'),
  live: () => import('./use/live'),
};
const started = new WeakSet<Element>();
export function startBlocks(root: ParentNode = document): void {
  for (const element of root.querySelectorAll<HTMLElement>('[data-use]')) {
    const load = uses[element.dataset.use!];
    if (!load || started.has(element)) continue;
    started.add(element);
    void load().then(({ start }) => start(element));
  }
}
startBlocks();
// The blurred outline goes away with the coming of the picture, because a part of it may show around the edges.
const clear = (picture: HTMLImageElement): void => {
  picture.style.background = '';
  delete picture.dataset.soft;
};
for (const picture of document.querySelectorAll<HTMLImageElement>('img[data-soft]'))
  if (picture.complete) clear(picture);
  else picture.addEventListener('load', () => clear(picture), { once: true });
