/** The list of entries as a table, a board or a calendar: filters, operations and moving with a mouse. Each move has a button as well. */
document.querySelectorAll<HTMLSelectElement>('[data-auto]').forEach((select) => {
  select.addEventListener('change', () => select.form!.requestSubmit());
  select.form!.querySelector<HTMLElement>('[data-auto-go]')!.hidden = true;
});

document.querySelectorAll<HTMLFormElement>('.view-more form').forEach((form) => {
  const all = form.querySelector<HTMLInputElement>('[data-w=all]');
  const read = (name: string): string => form.querySelector<HTMLInputElement>(`[data-w=${name}]`)!.value;
  if (all)
    form.addEventListener('submit', (event) => {
      if (!read('value').trim() && read('sign') !== 'none') {
        event.preventDefault();
        form.querySelector<HTMLInputElement>('[data-w=value]')!.focus();
        return;
      }
      all.disabled = false;
      all.value = `${read('path')}~${read('sign')}~${read('value').trim()}`;
    });
  const columns = form.querySelector<HTMLInputElement>('[name=cols]');
  if (columns)
    form.addEventListener('change', () => {
      columns.value = [...form.querySelectorAll<HTMLInputElement>('[data-col]:checked')].map((box) => box.value).join(',');
    });
});

const operation = document.querySelector<HTMLSelectElement>('[name=operation]');
if (operation) {
  const show = (): void => {
    document.querySelectorAll<HTMLElement>('[data-for]').forEach((part) => {
      part.hidden = !part.dataset.for!.split(' ').includes(operation.value);
    });
    const field = document.querySelector<HTMLSelectElement>('.bulk-bar [name=field]');
    document.querySelectorAll<HTMLElement>('[data-field-value]').forEach((part) => {
      part.hidden = part.dataset.fieldValue !== field?.value;
    });
  };
  operation.form!.addEventListener('change', show);
  show();
}

const dialog = document.querySelector<HTMLDialogElement>('#place');
if (dialog) {
  const form = dialog.querySelector('form')!;
  const fill = (item: HTMLElement, to: string): void => {
    form.querySelector<HTMLInputElement>('[name=id]')!.value = item.dataset.id!;
    form.querySelector<HTMLInputElement>('[name=to]')!.value = to;
    form.querySelector('[data-name]')!.textContent = item.querySelector('a')!.textContent;
  };
  const placeOf = (item: Element): string => item.closest<HTMLElement>('[data-to]')!.dataset.to!;
  dialog.querySelector('[data-close]')!.addEventListener('click', () => dialog.close());
  let dragged: HTMLElement | null = null;
  const area = document.querySelector<HTMLElement>('[data-drop-area]')!;
  area.addEventListener('click', (event) => {
    const item = (event.target as Element).closest('[data-place]')?.closest<HTMLElement>('[data-id]');
    if (item) {
      fill(item, placeOf(item));
      dialog.showModal();
    }
  });
  area.addEventListener('dragstart', (event) => {
    dragged = (event.target as Element).closest<HTMLElement>('[draggable=true]');
    if (dragged) {
      event.dataTransfer!.effectAllowed = 'move';
      event.dataTransfer!.setData('text/plain', dragged.dataset.id!);
      dragged.classList.add('dragged');
    }
  });
  area.addEventListener('dragend', () => {
    dragged?.classList.remove('dragged');
    dragged = null;
    area.querySelectorAll('.over').forEach((item) => item.classList.remove('over'));
  });
  area.querySelectorAll<HTMLElement>('[data-to]').forEach((lane) => {
    lane.addEventListener('dragover', (event) => {
      if (dragged) {
        event.preventDefault();
        lane.classList.add('over');
      }
    });
    lane.addEventListener('dragleave', (event) => {
      if (!lane.contains(event.relatedTarget as Node | null)) lane.classList.remove('over');
    });
    lane.addEventListener('drop', (event) => {
      event.preventDefault();
      if (!dragged || placeOf(dragged) === lane.dataset.to) return;
      fill(dragged, lane.dataset.to!);
      form.requestSubmit(form.querySelector<HTMLButtonElement>('button[value=place]')!);
    });
  });
}
