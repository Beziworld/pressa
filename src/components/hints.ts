/** Suggestions below every search field of the site: a list that works with the keyboard and with screen readers. */
interface Hint {
  title: string;
  url: string;
  type: string;
}
const root = document.documentElement;
const base = root.dataset.base ?? '';
const at = (address: string): string => (base && address.startsWith('/') && !address.startsWith(`${base}/`) ? base + address : address);
let last = 0;

function attach(input: HTMLInputElement): void {
  const list = document.createElement('ul');
  const id = `hints-${++last}`;
  Object.assign(list, { id, className: 'search-hints', hidden: true });
  list.setAttribute('role', 'listbox');
  document.body.append(list);
  for (const [name, value] of Object.entries({
    role: 'combobox',
    autocomplete: 'off',
    'aria-expanded': 'false',
    'aria-controls': id,
    'aria-autocomplete': 'list',
  }))
    input.setAttribute(name, value);
  let timer = 0;
  let turn = 0;
  let active = -1;
  const options = (): HTMLElement[] => [...list.querySelectorAll<HTMLElement>('[role=option]')];
  const close = (): void => {
    turn++;
    clearTimeout(timer);
    list.hidden = true;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const place = (): void => {
    const box = input.getBoundingClientRect();
    const width = Math.min(Math.max(box.width, 300), innerWidth - 16);
    Object.assign(list.style, {
      top: `${box.bottom + scrollY + 6}px`,
      left: `${Math.max(8, Math.min(box.left, innerWidth - width - 8)) + scrollX}px`,
      width: `${width}px`,
    });
  };
  const choose = (index: number): void => {
    active = index;
    options().forEach((item, place) => item.setAttribute('aria-selected', String(place === index)));
    const item = options()[index];
    if (item) {
      input.setAttribute('aria-activedescendant', item.id);
      item.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  };
  const show = (items: Hint[]): void => {
    if (!items.length) return close();
    list.replaceChildren(
      ...items.map((hint, index) => {
        const item = Object.assign(document.createElement('li'), { id: `${id}-${index}` });
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', 'false');
        item.dataset.url = at(hint.url);
        item.append(
          Object.assign(document.createElement('span'), { textContent: hint.title }),
          Object.assign(document.createElement('small'), { textContent: hint.type }),
        );
        return item;
      }),
    );
    active = -1;
    place();
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const question = input.value.trim();
    if (question.length < 2) return close();
    const mine = ++turn;
    timer = window.setTimeout(async () => {
      try {
        const response = await fetch(at(`/pressa/search?${new URLSearchParams({ q: question, language: root.lang })}`));
        const { items } = (await response.json()) as { items: Hint[] };
        if (mine === turn && document.activeElement === input) show(items);
      } catch {
        /* the field works without suggestions */
      }
    }, 180);
  });
  input.addEventListener('keydown', (event) => {
    if (list.hidden) return;
    const all = options();
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      choose(active + 1 >= all.length ? -1 : active + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      choose(active < 0 ? all.length - 1 : active - 1);
    } else if (event.key === 'Enter' && all[active]) {
      event.preventDefault();
      location.assign(all[active].dataset.url!);
    }
  });
  // The press comes before the field loses focus, which would close the list first.
  list.addEventListener('pointerdown', (event) => event.preventDefault());
  list.addEventListener('click', (event) => {
    const item = (event.target as Element).closest<HTMLElement>('[role=option]');
    if (item) location.assign(item.dataset.url!);
  });
  input.addEventListener('blur', close);
  addEventListener('resize', () => {
    if (!list.hidden) place();
  });
}
document.querySelectorAll<HTMLInputElement>('form[role=search] input[name=q]').forEach(attach);
