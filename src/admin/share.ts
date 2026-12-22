import { at } from './base';
import { t } from './t';

interface Link { id: number; author: string; until: string; opened: number }
/** Links to a preview for people without an account. */
export function startSharing(box: HTMLElement, toast: (text: string, ok?: boolean) => void): void {
  const list = box.querySelector('ul')!;
  const fresh = box.querySelector<HTMLElement>('[data-fresh]')!;
  const field = fresh.querySelector('input')!;
  let shown = 0;
  const counter = box.querySelector('.badge')!;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]>, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
  async function send(fields: Record<string, string>): Promise<void> {
    const body = new FormData();
    body.set('post', box.dataset.share!);
    for (const [name, value] of Object.entries(fields)) body.set(name, value);
    const response = await fetch(at('/admin/api/share'), { method: 'POST', body }).catch(() => null);
    const data = await response?.json().catch(() => null);
    if (!response?.ok) return toast(data?.error ?? t('Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.'));
    if (data.fresh) { shown = data.fresh.id; fresh.hidden = false; field.value = data.fresh.url; field.select(); }
    else if (!(data.links as Link[]).some((link) => link.id === shown)) fresh.hidden = true;
    draw(data.links);
  }
  const draw = (links: Link[]): void => {
    counter.textContent = links.length ? String(links.length) : '';
    list.replaceChildren(...links.map((link) => el('li', {}, el('span', {}, t('Do {date}', { date: link.until }), el('br', {}), el('small', { textContent: `${link.author}, ${t('otwarcia: {count}', { count: link.opened })}` })), el('button', { type: 'button', className: 'plain danger', textContent: t('Wyłącz'), onclick: () => void send({ action: 'stop', id: String(link.id) }) }))));
  };
  box.addEventListener('click', async (event) => {
    const what = (event.target as Element).closest<HTMLElement>('[data-do]')?.dataset.do;
    if (what === 'create') void send({ action: 'create', days: box.querySelector('select')!.value });
    if (what === 'copy') { try { await navigator.clipboard.writeText(field.value); toast(t('Skopiowano link.'), true); } catch { field.select(); toast(t('Zaznaczyliśmy link. Skopiuj go skrótem Ctrl+C.'), true); } }
  });
  draw(JSON.parse(box.querySelector('script')!.textContent!));
}
