import { t } from './t';

/** Arranging the start screen: buttons on every tile for a keyboard and a finger, and dragging for a mouse. */
const button = document.querySelector<HTMLButtonElement>('[data-arrange]');
const area = document.querySelector<HTMLElement>('[data-tiles]');
const form = document.querySelector<HTMLFormElement>('[data-arrange-form]');
if (button && area && form) {
  const columns = [...area.querySelectorAll<HTMLElement>('[data-column]')];
  const away = form.querySelector<HTMLElement>('[data-put-away]')!;
  const tiles = (): HTMLElement[] => [...area.querySelectorAll<HTMLElement>('[data-tile]')];
  const put = new Map<string, HTMLElement>();
  const chip = (key: string, name: string): HTMLButtonElement => {
    const one = Object.assign(document.createElement('button'), { type: 'button', className: 'chip', textContent: name });
    one.dataset.bring = key;
    return one;
  };
  const tool = (label: string, sign: string, run: () => void): HTMLButtonElement => {
    const one = Object.assign(document.createElement('button'), { type: 'button', textContent: sign });
    one.setAttribute('aria-label', label);
    one.addEventListener('click', () => {
      run();
      one.isConnected && one.focus();
    });
    return one;
  };
  const dress = (tile: HTMLElement): void => {
    if (tile.querySelector(':scope > .tile-tools')) return;
    const name = tile.dataset.name ?? '';
    const bar = Object.assign(document.createElement('div'), { className: 'tile-tools' });
    bar.append(
      Object.assign(document.createElement('b'), { textContent: name }),
      tool(t('W górę: {name}', { name }), '↑', () => {
        const before = tile.previousElementSibling;
        if (before) before.before(tile);
      }),
      tool(t('W dół: {name}', { name }), '↓', () => {
        const after = tile.nextElementSibling;
        if (after) after.after(tile);
      }),
      tool(t('Do drugiej kolumny: {name}', { name }), '⇄', () => {
        columns.find((column) => column !== tile.parentElement)!.append(tile);
      }),
      tool(t('Schowaj: {name}', { name }), '×', () => {
        put.set(tile.dataset.tile!, tile);
        tile.remove();
        away.append(chip(tile.dataset.tile!, name));
      }),
    );
    tile.prepend(bar);
    tile.draggable = true;
  };
  button.addEventListener('click', () => {
    const on = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(on));
    area.classList.toggle('is-arranged', on);
    form.hidden = !on;
    if (on) tiles().forEach(dress);
    else
      tiles().forEach((tile) => {
        tile.querySelector(':scope > .tile-tools')?.remove();
        tile.draggable = false;
      });
  });
  away.addEventListener('click', (event) => {
    const one = (event.target as Element).closest<HTMLElement>('[data-bring]');
    if (!one) return;
    // A tile put away before this visit was not printed, so an empty place stands for it until it is saved.
    const tile = put.get(one.dataset.bring!) ?? Object.assign(document.createElement('div'), { className: 'tile panel' });
    if (!tile.dataset.tile) {
      tile.dataset.tile = one.dataset.bring;
      tile.dataset.name = one.textContent!;
    }
    columns[0].append(tile);
    dress(tile);
    one.remove();
  });
  let dragged: HTMLElement | null = null;
  area.addEventListener('dragstart', (event) => {
    dragged = (event.target as Element).closest<HTMLElement>('[data-tile][draggable=true]');
    if (dragged) {
      event.dataTransfer!.effectAllowed = 'move';
      event.dataTransfer!.setData('text/plain', dragged.dataset.tile!);
      dragged.classList.add('dragged');
    }
  });
  area.addEventListener('dragend', () => {
    dragged?.classList.remove('dragged');
    dragged = null;
  });
  columns.forEach((column) =>
    column.addEventListener('dragover', (event) => {
      if (!dragged) return;
      event.preventDefault();
      const over = [...column.querySelectorAll<HTMLElement>(':scope > [data-tile]')].find((tile) => {
        const box = tile.getBoundingClientRect();
        return event.clientY < box.top + box.height / 2;
      });
      if (over !== dragged) column.insertBefore(dragged, over ?? null);
    }),
  );
  form.addEventListener('submit', () => {
    const keys = (column: HTMLElement): string[] =>
      [...column.querySelectorAll<HTMLElement>(':scope > [data-tile]')].map((tile) => tile.dataset.tile!);
    const hidden = [...away.querySelectorAll<HTMLElement>('[data-bring]')].map((item) => item.dataset.bring!);
    form.querySelector<HTMLInputElement>('[name=layout]')!.value = JSON.stringify({
      main: keys(columns.find((column) => column.dataset.column === 'main')!),
      side: keys(columns.find((column) => column.dataset.column === 'side')!),
      hidden,
    });
  });
}
