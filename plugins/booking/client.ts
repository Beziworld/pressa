/** Says the exact sum to pay now while a visitor chooses a ticket, people and weeks. The server counts it, so it is the one that will be charged. */
export {};
for (const form of document.querySelectorAll<HTMLFormElement>('form[data-plugin="booking"]')) {
  const place = form.querySelector<HTMLElement>('[data-due]');
  if (!place) continue;
  let turn = 0;
  let wait: ReturnType<typeof setTimeout> | undefined;
  const ask = async (): Promise<void> => {
    const mine = ++turn;
    const values = new URLSearchParams();
    for (const name of ['post', 'ticket', 'people', 'weeks', 'start', 'until', 'code', 'language']) {
      const value = new FormData(form).get(name);
      if (typeof value === 'string' && value) values.set(name, value);
    }
    try {
      const response = await fetch(`${new URL('price', form.action)}?${values}`, { headers: { accept: 'application/json' } });
      const said = (await response.json()) as { text: string; due: number };
      if (mine !== turn) return;
      place.textContent = said.text;
      // Nothing to pay now means that no way of paying has to be chosen.
      for (const way of form.querySelectorAll<HTMLInputElement>('input[name="payment"]')) {
        way.required = said.due > 0;
        const row = way.closest<HTMLElement>('label');
        if (row) row.hidden = said.due <= 0;
      }
    } catch {
      // The text printed by the server stays, and it is true as well.
    }
  };
  form.addEventListener('input', (event) => {
    const { name } = event.target as HTMLInputElement;
    if (!['ticket', 'people', 'weeks', 'code'].includes(name)) return;
    clearTimeout(wait);
    wait = setTimeout(() => void ask(), 250);
  });
  void ask();
}
