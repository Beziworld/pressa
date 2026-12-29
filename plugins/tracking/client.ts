import type { Measured, PageEvent, Thing } from './shop';

/** Tells the scripts of Google and Meta what happens in the shop, once the visitor has agreed to them. */
type Choices = Record<string, boolean>;
type Params = PageEvent['params'];
interface Way {
  gtm: boolean;
  ga: boolean;
  /** The tags of Google work before the answer, without cookies. */ early: boolean;
  /** Purchases the server reports by itself, so the browser stays quiet about them. */ server: string[];
}
const page = window as unknown as {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  fbq?: (...args: unknown[]) => void;
  pressaMeasure?: { agreed: Choices | null };
};
const META: Record<string, string> = {
  view_item: 'ViewContent',
  add_to_cart: 'AddToCart',
  begin_checkout: 'InitiateCheckout',
  purchase: 'Purchase',
};
const box = document.querySelector<HTMLElement>('[data-measure]');
const way = JSON.parse(box?.dataset.way ?? '{}') as Way;
const { event: first, things = {} } = JSON.parse(box?.dataset.measure || '{}') as Measured;

function send(name: string, params: Params, agreed: Choices | null): void {
  const quiet = (company: string): boolean => name === 'purchase' && way.server.includes(company);
  if (way.gtm && (way.early || agreed?.statistics || agreed?.marketing)) {
    page.dataLayer?.push({ ecommerce: null });
    page.dataLayer?.push({ event: name, ecommerce: params });
  }
  if (way.ga && (way.early || agreed?.statistics) && !quiet('google')) page.gtag?.('event', name, params);
  if (agreed?.marketing && META[name] && !quiet('meta'))
    page.fbq?.(
      'track',
      META[name],
      {
        currency: params.currency,
        value: params.value,
        content_type: 'product',
        content_ids: params.items.map((item) => item.item_id),
        contents: params.items.map((item) => ({ id: item.item_id, quantity: item.quantity, item_price: item.price })),
        ...(name === 'begin_checkout' ? { num_items: params.items.reduce((sum, item) => sum + item.quantity, 0) } : {}),
      },
      ...(params.transaction_id ? [{ eventID: params.transaction_id }] : []),
    );
}
/** A page opened again is not a second purchase or a second start of an order. */
function isNew({ name, params }: PageEvent): boolean {
  if (name !== 'purchase' && name !== 'begin_checkout') return true;
  const key = name === 'purchase' ? `pressa-measured:${params.transaction_id}` : 'pressa-measured';
  const value = name === 'purchase' ? '1' : JSON.stringify(params.items);
  try {
    const store = name === 'purchase' ? localStorage : sessionStorage;
    if (store.getItem(key) === value) return false;
    store.setItem(key, value);
  } catch {
    /* without the storage every visit counts */
  }
  return true;
}
let begun = false;
function begin(agreed: Choices | null): void {
  if (begun || !first || !(way.early || agreed?.statistics || agreed?.marketing)) return;
  begun = true;
  // The scripts of the companies come into the page right after the answer.
  setTimeout(() => {
    if (isNew(first)) send(first.name, first.params, agreed);
  }, 0);
}
if (box) {
  let agreed = page.pressaMeasure?.agreed ?? null;
  document.addEventListener('pressa:consent', (event) => {
    agreed = (event as CustomEvent<Choices>).detail;
    begin(agreed);
  });
  begin(agreed);
  const added = document.querySelector<HTMLElement>('[data-shop-added]');
  const form = added?.closest('[data-shop-views]')?.querySelector<HTMLFormElement>('form[action$="/pressa/shop/add"]');
  let last: Params | null = null;
  // The shop shows this line only when the thing really is in the basket.
  form?.addEventListener(
    'submit',
    () => {
      const data = new FormData(form);
      const [found, quantity] = [things[String(data.get('item'))] as Thing | undefined, Math.max(1, Number(data.get('quantity')) || 1)];
      const currency = first?.params.currency ?? '';
      last = found ? { currency, value: Math.round(found.price * quantity * 100) / 100, items: [{ ...found, quantity }] } : null;
      added!.hidden = true;
    },
    { capture: true },
  );
  if (added)
    new MutationObserver(() => {
      if (added.hidden || !last) return;
      send('add_to_cart', last, agreed);
      last = null;
    }).observe(added, { attributes: true, attributeFilter: ['hidden'] });
}
