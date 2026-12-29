/** The list of entries as a table, a board or a calendar: filters, operations and moving with a mouse. Each move has a button as well. */
document.querySelectorAll<HTMLSelectElement>('[data-auto]').forEach((select) => {
  select.addEventListener('change', () => select.form!.requestSubmit());
  select.form!.querySelector<HTMLElement>('[data-auto-go]')?.setAttribute('hidden', '');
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

const quick = document.querySelector<HTMLDialogElement>('#quick');
if (quick) {
  const form = quick.querySelector('form')!;
  const more = form.querySelector<HTMLAnchorElement>('[data-quick-more]')!;
  const list = more.href.replace(/\/$/, '');
  interface Quick {
    id: number;
    language: string;
    terms: Record<string, (string | number)[]>;
    [name: string]: unknown;
  }
  document.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLElement>('[data-quick]');
    if (!button) return;
    const entry = JSON.parse(button.dataset.quick!) as Quick;
    form.reset();
    form.querySelector('.people-choice input')?.dispatchEvent(new Event('input'));
    for (const name of ['id', 'version', 'title', 'slug', 'status', 'published_at', 'author_id']) {
      const input = form.querySelector<HTMLInputElement | HTMLSelectElement>(`[name=${name}]`);
      if (input) input.value = String(entry[name] ?? '').slice(0, name === 'published_at' ? 16 : undefined);
    }
    for (const name of ['sticky', 'comments_open']) {
      const input = form.querySelector<HTMLInputElement>(`[name=${name}]`);
      if (input) input.checked = !!entry[name];
    }
    for (const [name, chosen] of Object.entries(entry.terms)) {
      const line = form.querySelector<HTMLInputElement>(`[name="terms[${name}]"]`);
      if (line) line.value = chosen.join(', ');
      form.querySelectorAll<HTMLInputElement>(`[name="terms[${name}][]"]`).forEach((box) => {
        box.checked = chosen.map(String).includes(box.value);
        const label = box.closest('label')!;
        // Categories of other languages would only confuse, except for one the entry already has.
        label.hidden = !!label.dataset.language && label.dataset.language !== entry.language && !box.checked;
      });
    }
    more.href = `${list}/${entry.id}`;
    quick.showModal();
  });
  quick.querySelector('[data-close]')!.addEventListener('click', () => quick.close());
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
