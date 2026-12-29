import { at } from './base';
import { t } from './t';

interface Link {
  id: number;
  author: string;
  until: string;
  opened: number;
  locked: boolean;
  comments: boolean;
  seen: string;
}
interface People {
  owner: string;
  members: { id: number; name: string; role: string; asked: boolean; note: string; seen: string }[];
  visitors: { name: string; seen: string }[];
}
/** The window for sharing: people with access to this one entry, their requests, and links for those without an account. */
export function startSharing(box: HTMLDialogElement, toast: (text: string, ok?: boolean) => void): void {
  const find = <T extends HTMLElement>(selector: string): T => box.querySelector<T>(selector)!;
  const {
    links: first,
    people: known,
    roles,
  } = JSON.parse(find('script').textContent!) as { links: Link[]; people: People; roles: Record<string, string> };
  const fresh = find('[data-fresh]');
  const field = fresh.querySelector('input')!;
  const invite = find<HTMLFormElement>('[data-invite]');
  let shown = 0;
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: Partial<HTMLElementTagNameMap[K]>,
    ...children: (Node | string)[]
  ): HTMLElementTagNameMap[K] => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  async function send(fields: Record<string, string>): Promise<boolean> {
    const body = new FormData();
    body.set('post', box.dataset.share!);
    for (const [name, value] of Object.entries(fields)) body.set(name, value);
    const response = await fetch(at('/admin/api/share'), { method: 'POST', body }).catch(() => null);
    const data = await response?.json().catch(() => null);
    if (!response?.ok) {
      toast(data?.error ?? t('Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.'));
      return false;
    }
    if (data.fresh) {
      shown = data.fresh.id;
      fresh.hidden = false;
      field.value = data.fresh.url;
      field.select();
    } else if (!(data.links as Link[]).some((link) => link.id === shown)) fresh.hidden = true;
    draw(data.links);
    drawPeople(data.people);
    return true;
  }
  const choice = (role: string, name: string, run: (role: string) => void): HTMLSelectElement => {
    const select = el(
      'select',
      {},
      ...Object.entries(roles).map(([value, label]) => el('option', { value, textContent: label, selected: value === role })),
    );
    select.setAttribute('aria-label', t('Rola: {name}', { name }));
    select.addEventListener('change', () => run(select.value));
    return select;
  };
  const button = (text: string, className: string, run: () => void): HTMLButtonElement =>
    el('button', { type: 'button', className, textContent: text, onclick: run });
  function drawPeople({ owner, members, visitors }: People): void {
    const counter = document.querySelector('[data-open-share] .badge');
    const asking = members.filter((item) => item.asked).length;
    if (counter) {
      counter.textContent = asking ? String(asking) : '';
      (counter as HTMLElement).hidden = !asking;
    }
    find('.share-members').replaceChildren(
      ...(owner ? [el('li', {}, el('span', { textContent: owner }), el('small', { textContent: t('autor') }))] : []),
      ...members.map((item) =>
        el(
          'li',
          { className: item.asked ? 'asking' : '' },
          el(
            'span',
            {},
            el('b', { textContent: item.name }),
            el('br', {}),
            el('small', {
              textContent: item.asked
                ? [t('prosi o dostęp'), item.note].filter(Boolean).join(': ')
                : item.seen
                  ? t('ostatnio: {date}', { date: item.seen })
                  : t('jeszcze nie otwarto'),
            }),
          ),
          el(
            'span',
            { className: 'share-do' },
            ...(item.asked
              ? (() => {
                  let role = item.role;
                  return [
                    choice(item.role, item.name, (value) => {
                      role = value;
                    }),
                    button(t('Zgoda'), 'primary', () => void send({ action: 'invite', id: String(item.id), role })),
                    button(t('Odmów'), 'plain danger', () => void send({ action: 'remove', id: String(item.id) })),
                  ];
                })()
              : [
                  choice(item.role, item.name, (role) => void send({ action: 'invite', id: String(item.id), role })),
                  button(t('Odbierz'), 'plain danger', () => void send({ action: 'remove', id: String(item.id) })),
                ]),
          ),
        ),
      ),
    );
    const seen = find('.share-seen');
    seen.hidden = !visitors.length;
    seen
      .querySelector('ul')!
      .replaceChildren(
        ...visitors.map((item) => el('li', {}, el('span', { textContent: item.name }), el('small', { textContent: item.seen }))),
      );
  }
  const draw = (links: Link[]): void => {
    find('h3 .badge').textContent = links.length ? String(links.length) : '';
    find('.share-links').replaceChildren(
      ...links.map((link) =>
        el(
          'li',
          {},
          el(
            'span',
            {},
            t('Do {date}', { date: link.until }),
            el('br', {}),
            el('small', {
              textContent: [
                link.author,
                link.comments ? t('z uwagami') : '',
                link.locked ? t('z hasłem') : '',
                t('otwarcia: {count}', { count: link.opened }),
                link.seen && t('ostatnio: {date}', { date: link.seen }),
              ]
                .filter(Boolean)
                .join(', '),
            }),
          ),
          button(t('Wyłącz'), 'plain danger', () => void send({ action: 'stop', id: String(link.id) })),
        ),
      ),
    );
  };
  invite.addEventListener('submit', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const { person, role } = Object.fromEntries(new FormData(invite)) as Record<string, string>;
    if (await send({ action: 'invite', person, role })) {
      invite.reset();
      toast(t('Dostęp nadany. Wysłaliśmy e-mail z linkiem.'), true);
    }
  });
  box.addEventListener('click', async (event) => {
    if (event.target === box || (event.target as Element).closest('[data-close]')) return box.close();
    const what = (event.target as Element).closest<HTMLElement>('[data-do]')?.dataset.do;
    const password = find<HTMLInputElement>('[data-password]');
    if (
      what === 'create' &&
      (await send({
        action: 'create',
        days: find<HTMLSelectElement>('[data-days]').value,
        role: find<HTMLSelectElement>('[data-role]').value,
        password: password.value,
      }))
    )
      password.value = '';
    if (what === 'copy') {
      try {
        await navigator.clipboard.writeText(field.value);
        toast(t('Skopiowano link.'), true);
      } catch {
        field.select();
        toast(t('Zaznaczyliśmy link. Skopiuj go skrótem Ctrl+C.'), true);
      }
    }
  });
  document.querySelector('[data-open-share]')?.addEventListener('click', () => {
    box.showModal();
    void send({ action: 'people' });
  });
  if (new URLSearchParams(location.search).get('share') === 'open') document.querySelector<HTMLElement>('[data-open-share]')?.click();
  draw(first);
  drawPeople(known);
}
