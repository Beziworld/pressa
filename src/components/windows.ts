/**
 * Opens windows and bars when their time comes. One window at most opens during a visit to a page,
 * never while somebody is writing, and a closed one stays closed for as many days as the owner has
 * set. The day of closing is the only thing kept in the browser.
 */
const all = [...document.querySelectorAll<HTMLElement>('[data-window]')];
const key = (item: HTMLElement): string => `pressa-window-${item.dataset.window}`;
const read = (name: string): number => {
  try {
    return Number(localStorage.getItem(name)) || 0;
  } catch {
    return 0;
  }
};
const rests = (item: HTMLElement): boolean => Date.now() - read(key(item)) < Number(item.dataset.again) * 864e5;
const fits = (item: HTMLElement): boolean =>
  item.dataset.device === 'all' || (item.dataset.device === 'phone') === matchMedia('(max-width: 760px)').matches;
const busy = (): boolean =>
  !!document.querySelector('dialog[open], .consent:not([hidden])') ||
  !!document.activeElement?.matches('input, textarea, select, [contenteditable]');
let shown = false;
function open(item: HTMLElement, asked = false): void {
  if (!(item instanceof HTMLDialogElement)) {
    item.hidden = false;
    return;
  }
  if (item.open || (!asked && shown)) return;
  if (!asked && busy()) {
    setTimeout(() => open(item), 5000);
    return;
  }
  shown = true;
  item.showModal();
}
function close(item: HTMLElement): void {
  try {
    localStorage.setItem(key(item), String(Date.now()));
  } catch {
    /* The browser keeps nothing. */
  }
  if (item instanceof HTMLDialogElement) item.close();
  else item.hidden = true;
}
for (const item of all) {
  item.querySelector('[data-window-close]')?.addEventListener('click', () => close(item));
  item.addEventListener('cancel', () => close(item));
  item.addEventListener('click', (event) => {
    if (event.target === item) close(item);
  });
  // Whoever has sent the form or followed the link has done what the window asked for.
  item.addEventListener('submit', () => {
    try {
      localStorage.setItem(key(item), String(Date.now()));
    } catch {
      /* as above */
    }
  });
  item.querySelectorAll('a[href]').forEach((link) => link.addEventListener('click', () => close(item)));
  if (item.dataset.on === 'click' || rests(item) || !fits(item)) continue;
  if (item.dataset.on === 'time') setTimeout(() => open(item), Number(item.dataset.after) * 1000);
  if (item.dataset.on === 'scroll') {
    const watch = (): void => {
      if (((scrollY + innerHeight) / document.documentElement.scrollHeight) * 100 >= Number(item.dataset.depth) && scrollY > 0) {
        removeEventListener('scroll', watch);
        open(item);
      }
    };
    addEventListener('scroll', watch, { passive: true });
  }
  if (item.dataset.on === 'leave') {
    const watch = (event: MouseEvent): void => {
      if (event.clientY <= 0 && performance.now() > 5000) {
        document.removeEventListener('mouseleave', watch);
        open(item);
      }
    };
    document.addEventListener('mouseleave', watch);
  }
}
const fromAddress = (): void => {
  const item = all.find((one) => `#${one.id}` === location.hash);
  if (item) {
    open(item, true);
    history.replaceState(null, '', location.pathname + location.search);
  }
};
addEventListener('hashchange', fromAddress);
fromAddress();
