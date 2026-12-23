/**
 * Scripts of blocks for visitors. A block names what it needs in `data-use`, and a page downloads
 * only that. Every block shows its content without them.
 */
const uses: Record<string, () => Promise<{ start: (element: HTMLElement) => void }>> = { listing: () => import('./use/listing'), map: () => import('./use/map'), table: () => import('./use/table'), slider: () => import('./use/slider'), compare: () => import('./use/compare'), tabs: () => import('./use/tabs'), counters: () => import('./use/counters'), poll: () => import('./use/poll'), quiz: () => import('./use/quiz') };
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
