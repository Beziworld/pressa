/** Counts the order while somebody chooses dishes. The server counts and checks it again, so this is only a help. */
export {};
interface Zone {
  areas: string;
  fee: number;
  free: number;
  least: number;
  name: string;
}
for (const form of document.querySelectorAll<HTMLFormElement>('.rs-order')) {
  const sum = form.querySelector<HTMLElement>('[data-sum]')!;
  const place = form.querySelector<HTMLElement>('[data-delivery]');
  const code = form.querySelector<HTMLInputElement>('[name=postcode]');
  const at = form.querySelector<HTMLSelectElement>('[name=at]')!;
  const zones = JSON.parse(form.dataset.zones ?? '[]') as Zone[];
  const money = new Intl.NumberFormat(form.dataset.language, { style: 'currency', currency: 'PLN' });
  const piecesOf = (input: HTMLInputElement): number => Math.max(0, Number(input.value) || 0);
  /** The most exact beginning of a postcode wins, the same as on the server. */
  const zoneOf = (postcode: string): Zone | null => {
    const digits = postcode.replace(/\D/g, '');
    let [best, length] = [null as Zone | null, -1];
    for (const zone of zones) {
      const list = zone.areas
        .split(/[\s,;]+/)
        .map((area) => area.replace(/\D/g, ''))
        .filter(Boolean);
      for (const area of list.length ? list : [''])
        if (digits.startsWith(area) && area.length > length) [best, length] = [zone, area.length];
    }
    return best;
  };
  const count = (): void => {
    let total = 0;
    const pieces = new Map<string, number>();
    for (const input of form.querySelectorAll<HTMLInputElement>('[data-dish]')) {
      const many = piecesOf(input);
      total += many * Number(input.dataset.price);
      pieces.set(input.dataset.dish!, (pieces.get(input.dataset.dish!) ?? 0) + many);
      input.setCustomValidity(many && input.dataset.times?.[at.selectedIndex] === '0' ? form.dataset.late! : '');
    }
    for (const box of form.querySelectorAll<HTMLDetailsElement>('[data-extras]')) {
      const many = pieces.get(box.dataset.extras!) ?? 0;
      box.hidden = !many;
      // A choice that has to be made is shown at once.
      if (many && 'choice' in box.dataset && !box.dataset.shown) box.open = !!(box.dataset.shown = '1');
      for (const select of box.querySelectorAll('select')) {
        select.required = many > 0;
        total += many * Number(select.selectedOptions[0]?.dataset.price ?? 0);
      }
      for (const input of box.querySelectorAll<HTMLInputElement>('input')) {
        input.disabled = !many;
        input.max = String(many * 5);
        if (many) total += piecesOf(input) * Number(input.dataset.price);
      }
    }
    const delivery = new FormData(form).get('kind') === 'delivery';
    if (place) {
      place.hidden = !delivery;
      for (const input of place.querySelectorAll('input')) input.required = delivery;
    }
    const zone = delivery ? zoneOf(code?.value ?? '') : null;
    code?.setCustomValidity(delivery && code.value.replace(/\D/g, '').length === 5 && !zone ? form.dataset.far! : '');
    sum.hidden = !total;
    sum.textContent = `${money.format((total + (zone && total && !(zone.free && total >= zone.free) ? zone.fee : 0)) / 100)}${zone?.name ? ` (${zone.name})` : ''}`;
  };
  form.addEventListener('input', count);
  count();
}
