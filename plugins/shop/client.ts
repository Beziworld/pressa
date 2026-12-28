import { money } from './money';
import { pick } from './point-picker';

/** Shows the price of the chosen variant, keeps the sum of the checkout right and counts things in the basket. Without it everything still works, one page after another. */
const base = document.documentElement.dataset.base ?? '';
const badge = document.querySelector<HTMLElement>('.shop-badge');
function count(): void {
  if (!badge) return;
  const pieces = Number(/(?:^|;\s*)shop_count=(\d+)/.exec(document.cookie)?.[1] ?? 0);
  badge.hidden = !pieces || !!document.querySelector('[data-shop-checkout], .shop-cart');
  badge.querySelector('b')!.textContent = String(pieces);
}
count();
addEventListener('pageshow', count);

const buy = document.querySelector<HTMLElement>('[data-shop-views]');
if (buy) {
  const views = JSON.parse(buy.dataset.shopViews!) as { id: number; price: string; state: string; most: number; image: string }[];
  const form = buy.querySelector('form');
  const button = form?.querySelector('button');
  const show = (): void => {
    const view = views.find((item) => item.id === Number(form?.querySelector<HTMLSelectElement>('[name=item]')?.value));
    if (!view) return;
    buy.querySelector('[data-shop-price]')!.innerHTML = view.price;
    buy.querySelector('[data-shop-state]')!.innerHTML = view.state;
    form!.querySelector<HTMLInputElement>('[name=quantity]')!.max = String(Math.max(1, view.most));
    button!.disabled = view.most < 1;
  };
  form?.querySelector('[data-shop-item]')?.addEventListener('change', show);
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    button!.disabled = true;
    const answer = await fetch(`${base}/pressa/shop/add`, {
      method: 'POST',
      body: new FormData(form),
      headers: { Accept: 'application/json' },
    })
      .then((response) => response.ok)
      .catch(() => false);
    button!.disabled = false;
    // Whatever went wrong, the plain way says it in its own words.
    if (!answer) {
      form.submit();
      return;
    }
    buy.querySelector<HTMLElement>('[data-shop-added]')!.hidden = false;
    count();
  });
}

// A list of filters sends itself after a choice; the button stays for those without scripts.
const filters = document.querySelector<HTMLFormElement>('[data-shop-filters]');
if (filters) {
  // Empty fields only make the address longer.
  const send = (): void => {
    const query = new URLSearchParams(
      [...new FormData(filters)].filter(([, value]) => value !== '').map(([name, value]) => [name, String(value)]),
    ).toString();
    location.assign(`${filters.action.split('?')[0]}${query ? `?${query}` : ''}`);
  };
  filters.addEventListener('change', send);
  filters.addEventListener('submit', (event) => {
    event.preventDefault();
    send();
  });
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-shop-list]'))
  button.form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = button.form!;
    const answer = await fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } })
      .then((response) => (response.ok ? (response.json() as Promise<{ url: string }>) : null))
      .catch(() => null);
    if (!answer) {
      form.submit();
      return;
    }
    const link = document.createElement('a');
    link.href = answer.url;
    link.textContent = button.dataset.shopList!;
    link.setAttribute('role', 'status');
    form.replaceWith(link);
    link.focus();
  });

const checkout = document.querySelector<HTMLFormElement>('form[data-shop-checkout]');
if (checkout) {
  const { total, language, card } = JSON.parse(checkout.dataset.shopCheckout!) as { total: number; language: string; card: number };
  const chosen = (name: string): HTMLInputElement | null =>
    checkout.querySelector<HTMLInputElement>(`[name=${name}]:checked:not(:disabled)`);
  /** Hides choices that do not fit and moves the mark to the first one that does. */
  const fit = (name: string, fits: (row: HTMLElement) => boolean): void => {
    const rows = [...checkout.querySelectorAll<HTMLInputElement>(`[name=${name}]`)].map((input) => ({
      input,
      row: input.closest<HTMLElement>('.shop-choice')!,
    }));
    for (const { input, row } of rows) {
      const good = fits(row);
      row.hidden = !good;
      input.disabled = !good;
    }
    if (!chosen(name)) {
      const first = rows.find(({ input }) => !input.disabled);
      if (first) first.input.checked = true;
    }
  };
  const settle = (): void => {
    const country = checkout.querySelector<HTMLSelectElement>('[name=country]')!.value;
    fit('shipping', (row) => row.dataset.countries!.split(' ').includes(country));
    const way = chosen('shipping');
    for (const box of checkout.querySelectorAll<HTMLElement>('[data-for-way]')) {
      const open = !!way && way.value.startsWith(`${box.dataset.forWay}:`);
      const was = box.hidden;
      box.hidden = !open;
      box.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input[name], select').forEach((input) => {
        input.disabled = !open;
        input.required = open;
      });
      if (open && was) box.dispatchEvent(new Event('shop:open'));
    }
    fit('payment', (row) => !('onlyCod' in row.dataset) || way?.dataset.cod === '1');
    for (const box of checkout.querySelectorAll<HTMLInputElement>('[data-shop-open]')) {
      const part = checkout.querySelector<HTMLElement>(`#${box.dataset.shopOpen}`)!;
      part.hidden = !box.checked;
      part.querySelectorAll('input').forEach((input) => {
        input.disabled = !box.checked;
        input.required = box.checked;
      });
    }
    const sum = total + Number(way?.dataset.price ?? 0) + Number(chosen('payment')?.dataset.price ?? 0);
    checkout.querySelector('[data-shop-total]')!.textContent = money(Math.max(0, sum - card), 'PLN', language);
  };
  // Without scripts nobody could be asked before the form is sent, so the wish is only shown here.
  const wish = checkout.querySelector<HTMLElement>('[data-shop-remind]');
  if (wish) {
    const [box, email] = [wish.querySelector('input')!, checkout.querySelector<HTMLInputElement>('[name=email]')!];
    wish.hidden = false;
    const tell = (): void => {
      if (box.checked && !email.checkValidity()) return;
      const body = new FormData();
      body.set('email', email.value);
      body.set('language', language);
      if (box.checked) body.set('on', '1');
      void fetch(`${base}/pressa/shop/remind`, { method: 'POST', body }).catch(() => undefined);
    };
    box.addEventListener('change', tell);
    email.addEventListener('change', () => {
      if (box.checked) tell();
    });
  }
  // Data of a firm and the name of a town are only suggested: what somebody has typed stays.
  const field = (name: string): HTMLInputElement | null => checkout.querySelector<HTMLInputElement>(`[name=${name}]`);
  const put = (name: string, value: string): void => {
    const input = field(name);
    if (input && value && !input.value.trim()) {
      input.value = value;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
  field('nip')?.addEventListener('change', async () => {
    const nip = field('nip')!.value.replace(/\D/g, '');
    if (nip.length !== 10) return;
    const firm = await fetch(`${base}/pressa/shop/nip?n=${nip}`)
      .then((response) =>
        response.ok ? (response.json() as Promise<Record<'name' | 'street' | 'postcode' | 'city', string> | null>) : null,
      )
      .catch(() => null);
    if (firm) {
      put('company', firm.name);
      put('street', firm.street);
      put('postcode', firm.postcode);
      put('city', firm.city);
    }
  });
  for (const prefix of ['', 'to_'])
    field(`${prefix}postcode`)?.addEventListener('change', async () => {
      const [code, city] = [field(`${prefix}postcode`)!.value, field(`${prefix}city`)!];
      if (!/^\d{2}-?\d{3}$/.test(code.trim()) || (checkout.querySelector<HTMLInputElement>('[name=country]')?.value ?? 'PL') !== 'PL')
        return;
      const towns = await fetch(`${base}/pressa/shop/town?code=${encodeURIComponent(code)}`)
        .then((response) => response.json() as Promise<string[]>)
        .catch(() => []);
      if (towns.length === 1) put(`${prefix}city`, towns[0]);
      let list = document.getElementById(`towns_${prefix}`) as HTMLDataListElement | null;
      if (!list) {
        list = document.createElement('datalist');
        list.id = `towns_${prefix}`;
        checkout.append(list);
        city.setAttribute('list', list.id);
      }
      list.replaceChildren(
        ...towns.map((town) => {
          const option = document.createElement('option');
          option.value = town;
          return option;
        }),
      );
    });
  const postcode = (): string =>
    (checkout.querySelector<HTMLInputElement>('[name=other]')?.checked &&
      checkout.querySelector<HTMLInputElement>('[name=to_postcode]')?.value) ||
    checkout.querySelector<HTMLInputElement>('[name=postcode]')?.value ||
    '';
  checkout.querySelectorAll<HTMLElement>('[data-shop-point]').forEach((box) => pick(box, postcode));
  checkout.addEventListener('change', (event) => {
    settle();
    if ((event.target as HTMLInputElement).name === 'postcode')
      checkout.querySelector('[data-shop-point]:not([hidden])')?.dispatchEvent(new Event('shop:open'));
  });
  checkout.querySelectorAll<HTMLElement>('[data-for-way]').forEach((box) => {
    box.hidden = true;
  });
  settle();
  checkout.addEventListener('submit', () => {
    setTimeout(() => {
      checkout.querySelectorAll('button').forEach((button) => {
        button.disabled = true;
      });
    }, 0);
  });
  addEventListener('pageshow', () => {
    checkout.querySelectorAll('button').forEach((button) => {
      button.disabled = false;
    });
  });
  checkout.querySelector<HTMLElement>('#problem')?.focus();
}
