import { startBlocks } from '../block-scripts';

/** Changes the list in place when somebody narrows it down. The address follows, so the back button and links work as without a script. */
export function start(box: HTMLElement): void {
  const place = [...document.querySelectorAll('[data-use=listing]')].indexOf(box);
  let going: AbortController | undefined;
  let timer = 0;
  async function show(address: string, how: 'push' | 'replace' | null): Promise<void> {
    going?.abort();
    going = new AbortController();
    box.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(address, { signal: going.signal });
      const next = new DOMParser().parseFromString(await response.text(), 'text/html').querySelectorAll('[data-use=listing]')[place];
      if (!response.ok || !next) throw new Error(String(response.status));
      const focus = (document.activeElement as HTMLInputElement | null)?.name;
      const typed = box.contains(document.activeElement) ? (document.activeElement as HTMLInputElement).value : '';
      box.replaceChildren(...next.childNodes);
      if (how) history[how === 'push' ? 'pushState' : 'replaceState']({ listing: true }, '', address);
      const same = focus && box.querySelector<HTMLInputElement>(`[name="${CSS.escape(focus)}"]`);
      if (same) {
        same.focus();
        if (same.type === 'search' || same.type === 'text') {
          same.value = typed;
          same.setSelectionRange(typed.length, typed.length);
        }
      }
      startBlocks(box);
    } catch (error) {
      if ((error as Error).name !== 'AbortError') location.assign(address);
    } finally {
      box.removeAttribute('aria-busy');
    }
  }
  const addressOf = (form: HTMLFormElement): string => {
    const values = new URLSearchParams();
    for (const [name, value] of new FormData(form)) if (typeof value === 'string' && value.trim()) values.append(name, value.trim());
    return `${location.pathname}?${values}`;
  };
  box.addEventListener('submit', (event) => {
    const form = (event.target as HTMLElement).closest<HTMLFormElement>('.listing-form');
    if (!form) return;
    event.preventDefault();
    void show(addressOf(form), 'push');
  });
  box.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    const form = input.closest<HTMLFormElement>('.listing-form');
    if (form && input.matches('select, [type=checkbox], [type=date], [type=number]')) void show(addressOf(form), 'push');
  });
  box.addEventListener('input', (event) => {
    const input = event.target as HTMLInputElement;
    const form = input.closest<HTMLFormElement>('.listing-form');
    if (!form || input.type !== 'search') return;
    clearTimeout(timer);
    timer = window.setTimeout(() => void show(addressOf(form), 'replace'), 350);
  });
  box.addEventListener('click', (event) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('.pager a, .listing-go a');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    void show(link.href, 'push').then(() => {
      if (link.closest('.pager')) box.scrollIntoView({ block: 'start' });
    });
  });
  addEventListener('popstate', () => void show(location.href, null));
}
