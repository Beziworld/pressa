/** Counts the order while somebody chooses dishes. The server counts it again, so this is only a help. */
export {};
for (const form of document.querySelectorAll<HTMLFormElement>('.rs-order')) {
  const sum = form.querySelector<HTMLElement>('[data-sum]')!;
  const place = form.querySelector<HTMLElement>('[data-delivery]');
  const [fee, free] = [Number(form.dataset.fee), Number(form.dataset.free)];
  const money = new Intl.NumberFormat(form.dataset.language, { style: 'currency', currency: 'PLN' });
  const count = (): void => {
    const total = [...form.querySelectorAll<HTMLInputElement>('[data-price]')].reduce(
      (all, input) => all + Number(input.dataset.price) * Math.max(0, Number(input.value) || 0),
      0,
    );
    const delivery = new FormData(form).get('kind') === 'delivery';
    if (place) {
      place.hidden = !delivery;
      for (const input of place.querySelectorAll('input')) input.required = delivery;
    }
    sum.hidden = !total;
    sum.textContent = money.format((total + (delivery && total && !(free && total >= free) ? fee : 0)) / 100);
  };
  form.addEventListener('input', count);
  count();
}
