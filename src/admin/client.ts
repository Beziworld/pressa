import { fill, readPage } from './trusted.ts';
import { contrast, fixed, isColor } from '@/core/colors';
import { at, watchAddresses } from './base';
import './shell';
import { searchPeople } from './people-choice';
import './sure';
import { askAbout, startTogether, type Answers, type SaveResult } from './together';
import type { Writing } from './blocks/app';
import { watchStarts } from './changed';
import { t } from './t';
import { sendFile, watchForms } from './upload';
const $ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T | null => root.querySelector<T>(selector);
const $$ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T[] => [...root.querySelectorAll<T>(selector)];

watchAddresses();

let dirty = false;
/** Changes of a text written together are kept on the server at once, so only the others make the form unsaved. */
const touch = (live = false): void => {
  if (!live) {
    dirty = true;
    remind();
  }
  document.dispatchEvent(new CustomEvent('pressa:change', { detail: { live } }));
};

/** Says next to the button that something waits to be saved; the editor of entries has a place of its own for it. */
function remind(): void {
  const foot = $('form[data-guard]:not([data-block-editor]) > .form-foot');
  if (!foot || $('.unsaved', foot)) return;
  foot.append(Object.assign(document.createElement('small'), { className: 'unsaved', textContent: t('Niezapisane zmiany') }));
}
/** Prepares fields in a freshly added part of the page as well as on the first load. */
function enhance(root: ParentNode): void {
  $$('[data-fields]', root).forEach(applyConditions);
  $$('.row', root).forEach(titleRow);
  searchPeople(root);
  const areas = $$<HTMLTextAreaElement>('textarea[data-editor]', root).filter((area) => !area.dataset.ready);
  if (areas.length) {
    areas.forEach((area) => {
      area.dataset.ready = '1';
    });
    void import('./editor').then(({ mount }) =>
      areas.forEach((area) => mount(area, { pickMedia: () => openPicker('media', 'image/', false), touch })),
    );
  }
}

/** Shows a field only while the one it depends on has a matching value. */
function applyConditions(set: HTMLElement): void {
  const fields = $$(':scope > [data-field]', set);
  for (const field of fields) {
    if (!field.dataset.when) continue;
    const rule = JSON.parse(field.dataset.when) as { field: string; is: string[] };
    const source = fields.find((item) => item.dataset.field === rule.field);
    // Of a list of boxes any chosen one is enough.
    if (source?.classList.contains('field-checkbox')) {
      field.hidden = !$$<HTMLInputElement>('input[type=checkbox]:checked', source).some((item) => rule.is.includes(item.value));
      continue;
    }
    const input =
      source &&
      ($<HTMLInputElement>('input[type=radio]:checked', source) ??
        $<HTMLInputElement | HTMLSelectElement>('input:not([type=hidden]), select', source));
    const value = input instanceof HTMLInputElement && input.type === 'checkbox' ? (input.checked ? '1' : '') : (input?.value ?? '');
    field.hidden = !rule.is.includes(value);
  }
}
function titleRow(row: HTMLElement): void {
  const target = $('.row-title', row);
  const input = $$<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input[type=text], textarea, .pick span', row)
    .map((item) => ('value' in item ? item.value : ((item as HTMLElement).textContent ?? '')).replace(/<[^>]+>/g, ' ').trim())
    .find(Boolean);
  // A term says more of the row than the choices around it.
  const choice = $$<HTMLSelectElement>(
    $('.field-term:not([hidden]) select', row)
      ? '.field-term select'
      : '[data-field]:not([hidden], [data-field=who], [data-field=show_who], [data-field=depth]) select',
    row,
  )
    .filter((item) => item.value)
    .at(-1)?.selectedOptions[0]?.textContent;
  if (target) target.textContent = (input ?? choice ?? '').trim().slice(0, 70);
}

function addRow(repeater: HTMLElement, layout: string): void {
  const list = $(':scope > ol', repeater)!;
  const max = Number(repeater.dataset.max) || Infinity;
  if (list.children.length >= max) return;
  const index = Number(repeater.dataset.next);
  repeater.dataset.next = String(index + 1);
  addRowAt(repeater, layout, index);
  $<HTMLElement>('input:not([type=hidden]), select, textarea', list.lastElementChild!)?.focus();
  touch();
}
/** Adds a row under a given number, also for a row that somebody else has added. */
function addRowAt(repeater: HTMLElement, layout: string, index: number): void {
  const template = $$<HTMLTemplateElement>(':scope > template', repeater).find((item) => item.dataset.layout === layout);
  if (!template) return;
  const holder = document.createElement('template');
  fill(holder, template.innerHTML.replaceAll(repeater.dataset.token!, `r${index}`));
  const row = holder.content.firstElementChild as HTMLElement;
  $(':scope > ol', repeater)!.append(row);
  enhance(row);
}

interface Choice {
  id: number;
  label: string;
  image?: string;
  url?: string;
  detail?: string;
}
const picker = $<HTMLDialogElement>('#picker');

/** Opens the library of media or entries; resolves with the chosen items, or an empty list. */
function openPicker(source: 'media' | 'posts', kind: string, many: boolean): Promise<Choice[]> {
  if (!picker) return Promise.resolve([]);
  const search = $<HTMLInputElement>('input[type=search]', picker)!;
  const list = $('.picker-list', picker)!;
  const more = $<HTMLButtonElement>('.more', picker)!;
  const confirm = $<HTMLButtonElement>('[data-confirm]', picker)!;
  const upload = $('.upload', picker)!;
  const file = $<HTMLInputElement>('input[type=file]', picker)!;
  const folder = $<HTMLSelectElement>('select', picker);
  const chosen = new Map<number, Choice>();
  let page = 1;
  let request = 0;
  let timer = 0;
  $('#picker-title')!.textContent = source === 'media' ? t('Biblioteka mediów') : t('Wybierz treść');
  upload.hidden = source !== 'media';
  confirm.hidden = !many;
  search.value = '';
  if (folder) {
    folder.hidden = source !== 'media';
    folder.onchange = () => void load(true);
  }
  let load: (reset: boolean) => Promise<void> = async () => undefined;
  list.className = `picker-list ${source}`;

  return new Promise((resolve) => {
    const finish = (items: Choice[]): void => {
      picker.onclose = null;
      if (picker.open) picker.close();
      resolve(items);
    };
    const add = (item: Choice, first = false): void => {
      const button = document.createElement('button');
      button.type = 'button';
      if (item.image) button.append(Object.assign(new Image(), { src: item.image, alt: '', loading: 'lazy' }));
      button.append(Object.assign(document.createElement('span'), { textContent: item.label }));
      if (item.detail) button.append(Object.assign(document.createElement('small'), { textContent: item.detail }));
      button.onclick = () => {
        if (!many) return finish([item]);
        if (chosen.has(item.id)) chosen.delete(item.id);
        else chosen.set(item.id, item);
        button.setAttribute('aria-pressed', String(chosen.has(item.id)));
        confirm.textContent = chosen.size ? t('Wstaw wybrane ({count})', { count: chosen.size }) : t('Wstaw wybrane');
      };
      if (many) button.setAttribute('aria-pressed', String(chosen.has(item.id)));
      if (first) list.prepend(button);
      else list.append(button);
    };
    load = async (reset: boolean): Promise<void> => {
      const current = ++request;
      if (reset) page = 1;
      const response = await fetch(
        at(
          `/admin/api/${source}?${new URLSearchParams({ q: search.value, kind, page: String(page), ...(source === 'media' && folder?.value ? { folder: folder.value } : {}) })}`,
        ),
      );
      if (current !== request || !response.ok) return;
      const data = (await response.json()) as { items: Choice[]; pages: number };
      if (reset) list.replaceChildren();
      data.items.forEach((item) => add(item));
      if (!list.children.length) list.textContent = t('Nic tu nie ma.');
      more.hidden = page >= data.pages;
    };
    search.oninput = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => void load(true), 250);
    };
    more.onclick = () => {
      page++;
      void load(false);
    };
    confirm.onclick = () => finish([...chosen.values()]);
    file.onchange = async () => {
      for (const item of file.files ?? []) {
        try {
          const data = await sendFile<Choice>(item, folder?.value ?? '');
          if (!list.querySelector('button')) list.textContent = '';
          add(data, true);
        } catch (error) {
          toast((error as Error).message);
        }
      }
      file.value = '';
    };
    picker.onclose = () => finish([]);
    picker.showModal();
    void load(true);
  });
}
function toast(text: string, ok = false): void {
  $$('.notice.floating').forEach((item) => item.remove());
  const box = Object.assign(document.createElement('p'), { className: `notice floating ${ok ? 'ok' : 'error'}`, textContent: text });
  box.setAttribute('role', ok ? 'status' : 'alert');
  ($('dialog[open]') ?? document.body).append(box);
  setTimeout(() => box.remove(), ok ? 3500 : 8000);
}
const storePick = (pick: HTMLElement): void => {
  $<HTMLInputElement>('input[type=hidden]', pick)!.value = $$('li', pick)
    .map((item) => item.dataset.id)
    .join(',');
  touch();
};
function addPicks(pick: HTMLElement, items: Choice[]): void {
  const many = 'many' in pick.dataset;
  const list = $('ul', pick)!;
  for (const item of items) {
    if ($(`[data-id="${item.id}"]`, list)) continue;
    const row = document.createElement('li');
    row.dataset.id = String(item.id);
    if (many) row.draggable = true;
    if (item.image) row.append(Object.assign(new Image(), { src: item.image, alt: '' }));
    row.append(Object.assign(document.createElement('span'), { textContent: item.label }));
    const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'plain', textContent: t('Usuń') });
    remove.dataset.unpick = '';
    row.append(remove);
    list.append(row);
  }
}
/** Shows what somebody else has chosen. */
function drawPick(pick: HTMLElement, items: Choice[]): void {
  $('ul', pick)!.replaceChildren();
  addPicks(pick, items);
  $<HTMLInputElement>('input[type=hidden]', pick)!.value = items.map((item) => item.id).join(',');
}
/** Brings the form in line after a value has come from somebody else. */
function settled(node: HTMLElement): void {
  const set = node.closest<HTMLElement>('[data-fields]');
  if (set) applyConditions(set);
  const row = node.closest<HTMLElement>('.row');
  if (row) titleRow(row);
}
/** Chosen entries become lines of a menu, one each. */
async function addPosts(area: HTMLElement): Promise<void> {
  const repeater = $<HTMLElement>('[data-repeater]', area)!;
  for (const item of await openPicker('posts', '', true)) {
    addRow(repeater, $<HTMLElement>('[data-add]', repeater)!.dataset.add!);
    const row = $(':scope > ol', repeater)!.lastElementChild as HTMLElement;
    const pick = $<HTMLElement>('[data-pick=posts]', row)!;
    drawPick(pick, [item]);
    settled(pick);
    if (row instanceof HTMLDetailsElement) row.open = false;
    $$<HTMLDetailsElement>('details', row).forEach((part) => (part.open = false));
  }
  touch();
}
async function pickInto(pick: HTMLElement): Promise<void> {
  const many = 'many' in pick.dataset;
  const items = await openPicker(pick.dataset.pick as 'media' | 'posts', pick.dataset.kind ?? '', many);
  if (!items.length) return;
  const list = $('ul', pick)!;
  if (!many) list.replaceChildren();
  addPicks(pick, items);
  storePick(pick);
}

document.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const button = target.closest<HTMLElement>('button');
  if (!button) return;
  // Pictures in the text that say nothing to people who do not see them; one that only decorates may stay so.
  // Previews of blocks filled in by the site are left out, because the author cannot describe their pictures here.
  if (button.matches('[name=_action][value=publish]:not([hidden])')) {
    const silent = $$('.ProseMirror img:not(.ProseMirror-separator)').filter(
      (image) => !image.getAttribute('alt')?.trim() && !image.closest('.block-dynamic > [inert]'),
    ).length;
    if (
      silent &&
      !window.confirm(
        t('Obrazy bez opisu: {count}. Osoby niewidome nie dowiedzą się, co na nich jest. Opublikować mimo to?', { count: silent }),
      )
    )
      return event.preventDefault();
  }
  if (button.dataset.confirmText && !window.confirm(button.dataset.confirmText)) return event.preventDefault();
  if ('close' in button.dataset) picker?.close();
  if ('add' in button.dataset) addRow(button.closest<HTMLElement>('[data-repeater]')!, button.dataset.add!);
  if ('addPosts' in button.dataset) void addPosts(button.closest<HTMLElement>('[data-add-area]')!);
  if ('openPicker' in button.dataset) void pickInto(button.closest<HTMLElement>('[data-pick]')!);
  if ('unpick' in button.dataset) {
    const pick = button.closest<HTMLElement>('[data-pick]')!;
    button.closest('li')!.remove();
    storePick(pick);
  }
  const row = button.closest<HTMLElement>('.row');
  if (row && 'remove' in button.dataset) {
    row.remove();
    touch();
  }
  if (row && 'up' in button.dataset && row.previousElementSibling) {
    row.previousElementSibling.before(row);
    button.focus();
    touch();
  }
  if (row && 'down' in button.dataset && row.nextElementSibling) {
    row.nextElementSibling.after(row);
    button.focus();
    touch();
  }
});

const onEdit = (event: Event): void => {
  const target = event.target as HTMLElement;
  // The box may stand outside of its form and name it, as in a table whose rows have forms of their own.
  if (target.matches('[data-check-all]'))
    $$<HTMLInputElement>('input[name="ids[]"]')
      .filter((box) => box.form === (target as HTMLInputElement).form)
      .forEach((box) => {
        box.checked = (target as HTMLInputElement).checked;
      });
  if (!target.closest('form') || target.closest('dialog, [data-notes]')) return;
  const set = target.closest<HTMLElement>('[data-fields]');
  if (set) applyConditions(set);
  const row = target.closest<HTMLElement>('.row');
  if (row) titleRow(row);
  if (target.closest('form[data-guard]')) touch();
};
document.addEventListener('input', onEdit);
document.addEventListener('change', onEdit);
document.addEventListener('submit', (event) => {
  dirty = false;
  const button = event.submitter;
  if (button && 'busy' in (button as HTMLElement).dataset) button.classList.add('busy');
});
window.addEventListener('beforeunload', (event) => {
  if (dirty && $('form[data-guard]')) event.preventDefault();
});

/** Rows are dragged by the handle only, so text inside them can still be selected. */
let dragged: HTMLElement | null = null;
document.addEventListener('pointerdown', (event) => {
  const row = (event.target as HTMLElement).closest('.handle')?.closest<HTMLElement>('.row');
  if (row) row.draggable = true;
});
document.addEventListener('dragstart', (event) => {
  dragged = (event.target as HTMLElement).closest?.<HTMLElement>('.row[draggable=true], .pick li') ?? null;
  dragged?.classList.add('dragging');
});
document.addEventListener('dragover', (event) => {
  const over = (event.target as HTMLElement).closest<HTMLElement>('.row, .pick li');
  if (!dragged || !over || over === dragged || over.parentElement !== dragged.parentElement) return;
  event.preventDefault();
  const box = over.getBoundingClientRect();
  if (event.clientY < box.top + box.height / 2) over.before(dragged);
  else over.after(dragged);
});
document.addEventListener('dragend', () => {
  if (!dragged) return;
  dragged.classList.remove('dragging');
  const pick = dragged.closest<HTMLElement>('[data-pick]');
  if (dragged.classList.contains('row')) dragged.draggable = false;
  dragged = null;
  if (pick) storePick(pick);
  else touch();
});

/** Files are dragged onto folders, together with the ticked ones; a folder dragged onto another becomes a part of it. */
const library = $('[data-library]');
const tree = $('.folders');
if (tree) {
  let moved: { action: string; fields: [string, string][] } | null = null;
  document.addEventListener('dragstart', (event) => {
    const item = (event.target as HTMLElement).closest?.<HTMLElement>('[data-media], [data-folder]');
    moved = null;
    if (!item) return;
    event.dataTransfer!.effectAllowed = 'move';
    if (item.dataset.folder) {
      moved = { action: 'folder-move', fields: [['folder', item.dataset.folder]] };
      return;
    }
    const ticked = library ? $$<HTMLInputElement>('input[name="ids[]"]:checked', library).map((box) => box.value) : [];
    moved = { action: 'move', fields: (ticked.includes(item.dataset.media!) ? ticked : [item.dataset.media!]).map((id) => ['ids[]', id]) };
  });
  const target = (event: DragEvent): HTMLElement | null => {
    const item = (event.target as HTMLElement).closest<HTMLElement>('[data-drop]');
    return moved && item && !(moved.action === 'folder-move' && moved.fields[0][1] === item.dataset.drop) ? item : null;
  };
  const mark = (item: HTMLElement | null): void =>
    $$('.over', tree)
      .concat(item ?? [])
      .forEach((node) => node.classList.toggle('over', node === item));
  tree.addEventListener('dragover', (event) => {
    const item = target(event);
    mark(item);
    if (item) event.preventDefault();
  });
  tree.addEventListener('dragleave', () => mark(null));
  tree.addEventListener('drop', async (event) => {
    const item = target(event);
    mark(null);
    if (!item) return;
    event.preventDefault();
    const body = new FormData();
    body.set('_action', moved!.action);
    body.set('target', item.dataset.drop!);
    for (const [name, value] of moved!.fields) body.append(name, value);
    const response = await fetch(location.href, { method: 'POST', body, redirect: 'manual' });
    // A refused move comes back as the screen with a message, a finished one as a redirect.
    if (response.type === 'opaqueredirect') return location.reload();
    const error = readPage(await response.text()).querySelector('.notice')?.textContent;
    toast(error || t('Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.'));
  });
}

/** Live preview of the customizer: saves a private draft and refreshes the frame. */
const frame = $<HTMLIFrameElement>('#customize-frame');
if (frame) {
  const form = $<HTMLFormElement>('form[data-customize]')!;
  const embedded = document.documentElement.classList.contains('embedded') && parent !== window;
  let timer = 0;
  const refresh = (): void => {
    clearTimeout(timer);
    timer = window.setTimeout(async () => {
      const response = await fetch(at('/admin/api/customize'), { method: 'POST', body: new FormData(form) });
      if (response.ok && embedded) parent.postMessage({ pressa: 'look', theme: new FormData(form).get('theme') }, location.origin);
      else if (response.ok) {
        const top = frame.contentWindow?.scrollY ?? 0;
        frame.onload = () => frame.contentWindow?.scrollTo(0, top);
        frame.contentWindow?.location.reload();
      }
    }, 350);
  };
  form.addEventListener('input', refresh);
  watchStarts(form);
  document.addEventListener('pressa:change', refresh);
  $$<HTMLButtonElement>('[data-width]').forEach((button) =>
    button.addEventListener('click', () => {
      frame.style.width = button.dataset.width!;
      $$('[data-width]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
      // Sizes that differ between devices are set for the one that is being looked at.
      form.dataset.at = button.dataset.at;
    }),
  );
  /** Opens the setting of the part of the page that was clicked. */
  addEventListener('message', (event) => {
    if (event.origin !== location.origin || event.data?.pressa !== 'pick') return;
    const field = $(`[data-field="${CSS.escape(String(event.data.field))}"]`, form);
    if (!field) return;
    $$<HTMLDetailsElement>('details.fold', form).forEach((fold) => {
      fold.open = fold.contains(field);
    });
    field.scrollIntoView({ block: 'center' });
    $<HTMLElement>('input:not([type=hidden]), button, textarea, select', field)?.focus({ preventScroll: true });
  });
  const phone = $<HTMLDialogElement>('#phone-view');
  $('[data-phone]')?.addEventListener('click', async () => {
    const response = await fetch(at('/admin/api/customize-phone'), { method: 'POST', body: new FormData(form) });
    if (!response.ok || !phone) return toast(t('Nie udało się przygotować podglądu.'));
    const { url, code, local } = await response.json();
    fill($('.qr', phone)!, code);
    $('code', phone)!.textContent = url;
    $('[data-local]', phone)!.hidden = !local;
    phone.showModal();
  });
}

/** Fields with a place: the address is looked up by the server and gives the numbers. */
document.addEventListener('click', async (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-locate]');
  if (!button) return;
  const [address, lat, lng] = $$<HTMLInputElement>('input', button.closest<HTMLElement>('[data-place]')!);
  const said = $('[role=status]', button.closest<HTMLElement>('[data-place]')!)!;
  button.disabled = true;
  try {
    const response = await fetch(at(`/admin/api/locate?${new URLSearchParams({ q: address.value })}`));
    const spot = (await response.json()) as { lat?: number; lng?: number; label?: string; error?: string };
    if (spot.lat === undefined) said.textContent = spot.error ?? '';
    else {
      lat.value = String(spot.lat);
      lng.value = String(spot.lng);
      said.textContent = spot.label ?? '';
      address.dispatchEvent(new Event('input', { bubbles: true }));
    }
  } catch {
    said.textContent = t('Nie udało się połączyć. Spróbuj ponownie.');
  }
  button.disabled = false;
});
/** Colour fields: the picker and the code follow each other, and the contrast is counted with every change. */
{
  const boxes = $$<HTMLElement>('[data-color]');
  const code = (box: HTMLElement): HTMLInputElement => $<HTMLInputElement>('input[type=text]', box)!;
  const byName = (name: string): string => {
    if (name.startsWith('#')) return name;
    const box = $(`[data-field="${name}"] [data-color]`);
    return box ? code(box).value || box.dataset.fallback || '' : '';
  };
  const check = (box: HTMLElement): void => {
    const note = $('.contrast', box);
    if (!note) return;
    const color = code(box).value.trim();
    const backs = (box.dataset.against ?? '').split(',').map(byName).filter(isColor);
    note.hidden = !isColor(color) || !backs.length;
    if (note.hidden) return;
    const worst = backs.map((back) => ({ back, value: contrast(color, back) })).sort((a, b) => a.value - b.value)[0];
    const weak = worst.value < 4.5;
    note.classList.toggle('weak', weak);
    note.replaceChildren(
      weak
        ? t('Kontrast {value}:1, za słaby. Potrzeba 4,5:1.', { value: (Math.floor(worst.value * 10) / 10).toLocaleString() })
        : t('Kontrast {value}:1, w porządku.', { value: (Math.floor(worst.value * 10) / 10).toLocaleString() }),
    );
    if (!weak) return;
    const repair = Object.assign(document.createElement('button'), { type: 'button', textContent: t('Popraw') });
    repair.onclick = () => {
      const input = code(box);
      input.value = backs.reduce((now, back) => fixed(now, back), color);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    note.append(repair);
  };
  boxes.forEach((box) => {
    const [picker, input] = [$<HTMLInputElement>('input[type=color]', box)!, code(box)];
    picker.addEventListener('input', () => {
      input.value = picker.value;
    });
    input.addEventListener('input', () => {
      if (/^#[0-9a-f]{6}$/i.test(input.value.trim())) picker.value = input.value.trim();
    });
  });
  if (boxes.length) {
    boxes.forEach(check);
    document.addEventListener('input', (event) => {
      if ((event.target as HTMLElement).closest?.('[data-color]')) boxes.forEach(check);
    });
  }
}

/* Help about the present screen */
const help = $('#help');
const helper = $<HTMLButtonElement>('[data-help]');
if (help && helper) {
  const turn = (open: boolean): void => {
    help.hidden = !open;
    helper.setAttribute('aria-expanded', String(open));
    if (open) $('#help-title', help)!.focus();
    else helper.focus();
  };
  helper.addEventListener('click', () => turn(!!help.hidden));
  $('[data-help-close]', help)!.addEventListener('click', () => turn(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !help.hidden) turn(false);
    if (event.key === '?' && !(event.target as HTMLElement).closest('input, textarea, select, [contenteditable=true]')) {
      event.preventDefault();
      turn(!!help.hidden);
    }
  });
}
/* A step of the tour points at a thing on the screen */
const bubble = $('.tour');
if (bubble) void import('./tour-bubble').then(({ startTour }) => startTour(bubble));

/* The worker shows notifications and lets the panel be installed. It needs an encrypted connection or this very computer. */
if ('serviceWorker' in navigator && isSecureContext)
  void navigator.serviceWorker.register(at('/admin/sw.js'), { scope: at('/admin') }).catch(() => undefined);
$$<HTMLSelectElement>('[data-rows]').forEach((select) => {
  select.addEventListener('change', () => select.form!.requestSubmit());
  $('[data-rows-go]', select.form!)?.setAttribute('hidden', '');
});
const pushBox = $('[data-push]');
if (pushBox) void import('./push').then(({ startPush }) => startPush(pushBox));

$$<HTMLButtonElement>('[data-copy]').forEach((button) =>
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(button.dataset.copy!);
    toast(t('Skopiowano.'), true);
  }),
);

/* Search across the panel */
const palette = $<HTMLDialogElement>('#palette');
if (palette) {
  const input = $<HTMLInputElement>('input', palette)!;
  const list = $('div', palette)!;
  const screens = $$<HTMLAnchorElement>('.sidebar li a').map((link) => ({
    label: ($('span', link) ?? link).textContent!.trim(),
    url: link.getAttribute('href')!,
    icon: $('svg', link)?.outerHTML ?? '',
    detail: t('Ekran'),
  }));
  let timer = 0;
  let request = 0;
  interface Row {
    label: string;
    url: string;
    icon?: string;
    detail: string;
    order?: boolean;
    command?: string;
    press?: string;
  }
  /* The entry this screen is about: its commands come first */
  const entry = /\/admin\/(?:content\/[\w-]+|versions|beside)\/(\d+)(?:\/all)?\/?$/.exec(location.pathname)?.[1] ?? '';
  let ready: Row[] | null = null;
  /* Screens opened lately, kept in this browser only */
  const LATELY = 'pressa:lately';
  const lately = (): Row[] => {
    try {
      return JSON.parse(localStorage.getItem(LATELY) ?? '[]') as Row[];
    } catch {
      return [];
    }
  };
  const here = location.pathname + location.search;
  const heading = $('.page-head h1')?.textContent?.trim() ?? $<HTMLTextAreaElement>('#post-title')?.value.trim();
  if (heading && !/\/new$/.test(location.pathname))
    try {
      localStorage.setItem(
        LATELY,
        JSON.stringify(
          [
            { label: heading, url: here, detail: t('Ostatnio otwarte') },
            ...lately().filter((item) => item.url !== here && item.label !== heading),
          ].slice(0, 9),
        ),
      );
    } catch {
      /* storage is full or disabled */
    }
  const order = (id: string): void => {
    const form = Object.assign(document.createElement('form'), { method: 'post', action: at('/admin/command') });
    for (const [name, value] of [
      ['id', id],
      ['on', entry],
      ['back', here],
    ])
      form.append(Object.assign(document.createElement('input'), { type: 'hidden', name, value }));
    document.body.append(form);
    form.submit();
  };
  const draw = (items: Row[]): void => {
    list.replaceChildren(
      ...items.map((item, index) => {
        const link = Object.assign(document.createElement('a'), { href: item.url || '#' });
        fill(link, item.icon ?? '');
        const button = item.press ? $<HTMLElement>(item.press) : null;
        if (button)
          link.addEventListener('click', (event) => {
            event.preventDefault();
            palette.close();
            button.click();
          });
        else if (item.command)
          link.addEventListener('click', (event) => {
            event.preventDefault();
            order(item.command!);
          });
        link.append(item.label, Object.assign(document.createElement('small'), { textContent: item.detail }));
        link.setAttribute('aria-selected', String(index === 0));
        return link;
      }),
    );
    if (!items.length) list.append(Object.assign(document.createElement('p'), { textContent: t('Nic nie znaleziono.') }));
  };
  const rowsOf = (items: Row[]): Row[] =>
    items.map((item) => ({ ...item, url: item.url && at(item.url) })).filter((item) => item.command || item.press || item.url !== here);
  const search = (): void => {
    const query = input.value.trim().toLowerCase();
    const found: Row[] = query
      ? screens.filter((screen) => screen.label.toLowerCase().includes(query)).slice(0, 6)
      : [
          ...(ready ?? []).slice(0, 12),
          ...lately()
            .filter((item) => item.url !== here)
            .slice(0, 6),
          ...screens,
        ].slice(0, 14 + (ready?.length ?? 0));
    draw(found);
    clearTimeout(timer);
    const turn = ++request;
    if (!query && entry && !ready)
      void fetch(at(`/admin/api/find?${new URLSearchParams({ on: entry })}`))
        .then((response) => (response.ok ? response.json() : { items: [] }))
        .then(({ items }: { items: Row[] }) => {
          ready = rowsOf(items);
          if (turn === request) search();
        })
        .catch(() => undefined);
    if (query.length > 1)
      timer = window.setTimeout(async () => {
        const response = await fetch(at(`/admin/api/find?${new URLSearchParams({ q: query, on: entry })}`));
        if (!response.ok || turn !== request) return;
        const { items } = (await response.json()) as { items: Row[] };
        const full = rowsOf(items);
        // Something to do is meant more often than a screen that only has the word in its name.
        const orders = full.filter((item) => item.order);
        draw([
          ...orders,
          ...found.filter((item) => !orders.some((other) => other.url === item.url)),
          ...full.filter((item) => !orders.includes(item)),
        ]);
      }, 200);
  };
  const open = (): void => {
    input.value = '';
    search();
    palette.showModal();
  };
  input.addEventListener('input', search);
  $$('[data-palette], [data-palette-open]').forEach((button) => button.addEventListener('click', open));
  palette.addEventListener('click', (event) => {
    if (event.target === palette) palette.close();
  });
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'k' && !event.defaultPrevented) {
      event.preventDefault();
      if (!palette.open) open();
    }
  });
  input.addEventListener('keydown', (event) => {
    const links = $$('a', list);
    const at = links.findIndex((link) => link.getAttribute('aria-selected') === 'true');
    if (event.key === 'Enter') {
      event.preventDefault();
      links[at]?.click();
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const next = links[(at + (event.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length];
    links.forEach((link) => link.setAttribute('aria-selected', String(link === next)));
    next?.scrollIntoView({ block: 'nearest' });
  });
}
document.addEventListener('click', (event) =>
  $$<HTMLDetailsElement>('.drop[open]').forEach((drop) => {
    if (!drop.contains(event.target as Node)) drop.open = false;
  }),
);
/* Folded groups of the menu are remembered for a year, within the panel only */
$$<HTMLDetailsElement>('[data-nav]').forEach((group) =>
  group.querySelector('summary')!.addEventListener('click', () =>
    setTimeout(() => {
      const now = new Map(
        (document.cookie.match(/(?:^|; )pressa_nav=([^;]*)/)?.[1] ?? '')
          .split(',')
          .filter(Boolean)
          .map((part) => part.split(':') as [string, string]),
      );
      now.set(encodeURIComponent(group.dataset.nav!), group.open ? '1' : '0');
      document.cookie = `pressa_nav=${[...now].map((part) => part.join(':')).join(',')}; path=${at('/admin')}; max-age=31536000; samesite=lax`;
    }),
  ),
);
$$('[data-fade]').forEach((item) => setTimeout(() => item.remove(), 3500));

/* Entry editor: saving without leaving the page, a local copy of unsaved text and the side panel */
const desk = $<HTMLFormElement>('form[data-block-editor]');
if (desk) {
  const state = $('[data-state]', desk)!;
  const area = $<HTMLTextAreaElement>('#content', desk);
  const title = $<HTMLTextAreaElement>('#post-title', desk)!;
  const key = `pressa:${location.pathname}`;
  let timer = 0;
  let edits = 0;
  const say = sessionStorage.getItem('pressa:say');
  if (say) {
    sessionStorage.removeItem('pressa:say');
    toast(say, true);
  }
  const together = startTogether(desk, toast);
  let writing: Promise<Writing> | null = null;
  document.addEventListener('pressa:change', (event) => {
    if ((event as CustomEvent).detail?.live) return;
    edits++;
    state.textContent = `- ${t('niezapisane zmiany')}`;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ at: new Date().toISOString(), saved: desk.dataset.saved, title: title.value, content: area?.value }),
        );
      } catch {
        /* storage is full or disabled */
      }
    }, 1500);
  });
  const copy = JSON.parse(localStorage.getItem(key) ?? 'null') as { at?: string; saved?: string; title: string; content?: string } | null;
  // The copy on the server holds the whole form, so the one from this browser is offered only when it is newer.
  const newer = !desk.dataset.draft || (copy?.at ?? '') > new Date(Date.parse(desk.dataset.draft) + 20_000).toISOString();
  if (desk.dataset.reopened !== undefined) {
    localStorage.removeItem(key);
    setTimeout(touch);
  } else if (copy && newer && copy.saved === desk.dataset.saved && (copy.title !== title.value || copy.content !== area?.value)) {
    const box = Object.assign(document.createElement('div'), { className: 'notice floating ok' });
    const use = Object.assign(document.createElement('button'), { type: 'button', className: 'plain', textContent: t('Przywróć') });
    const drop = Object.assign(document.createElement('button'), { type: 'button', className: 'plain', textContent: t('Odrzuć') });
    use.onclick = () => {
      title.value = copy.title;
      if (area) {
        area.value = copy.content ?? '';
        area.dispatchEvent(new Event('pressa:load'));
      }
      box.remove();
      touch();
    };
    drop.onclick = () => {
      localStorage.removeItem(key);
      box.remove();
    };
    box.append(t('W tej przeglądarce są niezapisane zmiany.'), use, drop);
    document.body.append(box);
  } else {
    localStorage.removeItem(key);
    if (desk.dataset.draft) {
      const go = (value: string): string => {
        const url = new URL(location.href);
        url.searchParams.set('draft', value);
        return url.pathname + url.search;
      };
      const box = Object.assign(document.createElement('div'), { className: 'notice floating ok' });
      box.setAttribute('role', 'status');
      const link = (text: string, value: string): HTMLButtonElement => {
        const button = Object.assign(document.createElement('button'), { type: 'button', className: 'plain', textContent: text });
        button.onclick = () => location.assign(go(value));
        return button;
      };
      box.append(
        t('Masz niezapisane zmiany z {date}.', { date: desk.dataset.draftDate ?? '' }),
        link(t('Przywróć'), 'open'),
        link(t('Odrzuć'), 'drop'),
      );
      document.body.append(box);
    }
  }

  desk.addEventListener('submit', async (event) => {
    const button = event.submitter as HTMLButtonElement | null;
    const action = button?.value || 'save';
    if (action === 'trash' || action === 'unplan') return void localStorage.removeItem(key);
    event.preventDefault();
    const visible = button?.hidden ? $<HTMLButtonElement>('.ed-actions [value=save]', desk)! : button!;
    if (visible.classList.contains('busy')) return;
    visible.classList.add('busy');
    try {
      await together.pause();
      const answers: Answers = {};
      let result: SaveResult;
      let sent: number;
      for (;;) {
        const source = await (await writing)?.settle();
        if (source === null) {
          dirty = true;
          return toast(t('Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.'));
        }
        sent = edits;
        const body = new FormData(desk);
        if (source) body.set('live', source);
        body.set('_action', action);
        if (answers.version) {
          body.set('against', String(answers.version));
          body.set('choices', JSON.stringify(answers.choices));
        }
        const response = await fetch(location.pathname + location.search.replace(/([?&])(draft|plan)=\w+/, '$1'), {
          method: 'POST',
          body,
          headers: { 'X-Requested-With': 'pressa-editor' },
        });
        result = (await response.json()) as SaveResult;
        if (!result.conflict) break;
        const choices = await askAbout(result.conflict);
        if (!choices) {
          dirty = true;
          return toast(t('Nie zapisano. Twoje zmiany są nadal w edytorze.'));
        }
        Object.assign(answers, { version: result.conflict.version, choices });
        // The answers fit the text they were given for, so it stays as it is until they are stored.
        desk.inert = true;
      }
      if (!result.ok) {
        dirty = true;
        return toast(result.text);
      }
      clearTimeout(timer);
      // Words typed while the request was on its way are not part of what was stored.
      const typed = edits !== sent;
      dirty = typed;
      if (!typed) localStorage.removeItem(key);
      const changed = ['status', 'template'].some((name) => {
        const field = $<HTMLSelectElement>(`#${name}`, desk);
        return (
          field &&
          !field.selectedOptions[0]?.defaultSelected &&
          !(field.selectedIndex === 0 && ![...field.options].some((option) => option.defaultSelected))
        );
      });
      const fresh = desk.dataset.entry!.startsWith('new');
      if (typed && result.merged) return toast(result.text, true);
      if (typed && fresh) {
        // The entry exists now, so the next save has to go to it.
        const id = result.url!.split('/').pop()!;
        history.replaceState(null, '', at(result.url!));
        const place = `${desk.dataset.type}/${id}/${desk.dataset.place!.split('/')[2]}`;
        Object.assign(desk.dataset, { entry: id, place });
        $<HTMLInputElement>('[name=place]', desk)!.value = place;
      }
      const status = $<HTMLSelectElement>('#status', desk);
      if (action === 'publish' && status) status.value = 'publish';
      if (result.merged || desk.dataset.reopened !== undefined) sessionStorage.setItem('pressa:say', result.text);
      if (
        !typed &&
        (result.merged ||
          desk.dataset.reopened !== undefined ||
          action === 'publish' ||
          action === 'plan' ||
          action === 'become' ||
          changed ||
          fresh)
      )
        return location.assign(at(result.url!));
      $<HTMLInputElement>('[name=version]', desk)!.value = String(result.version);
      state.textContent = typed ? `- ${t('niezapisane zmiany')}` : `- ${t('zapisano')}`;
      desk.dataset.saved = '';
      toast(result.text, true);
    } catch {
      dirty = true;
      toast(t('Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.'));
    } finally {
      desk.inert = false;
      visible.classList.remove('busy');
      together.resume(dirty);
    }
  });
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 's') {
      event.preventDefault();
      const save = $<HTMLButtonElement>('.ed-actions [value=save]', desk);
      if (save) desk.requestSubmit(save);
    }
  });
  title.addEventListener('input', () => {
    title.value = title.value.replace(/\n/g, ' ');
  });
  const side = $('.ed-side', desk)!;
  if (innerWidth <= 1000) side.hidden = true;
  $('[data-panel]', desk)!.addEventListener('click', (event) => {
    side.hidden = !side.hidden;
    (event.currentTarget as HTMLElement).setAttribute('aria-pressed', String(!side.hidden));
  });
  $$('[data-tab]', desk).forEach((tab) =>
    tab.addEventListener('click', () => {
      $$('[data-tab]', desk).forEach((item) => item.setAttribute('aria-pressed', String(item === tab)));
      $('#tab-entry')!.hidden = tab.dataset.tab !== 'entry';
      $('#tab-block')!.hidden = tab.dataset.tab !== 'block';
    }),
  );
  const live =
    desk.dataset.live && desk.dataset.reopened === undefined
      ? {
          ...(JSON.parse(desk.dataset.live) as {
            build: string;
            user: { id: number; name: string; photo?: string };
            level: 'read' | 'comment' | 'suggest' | 'edit';
          }),
          post: desk.dataset.entry!,
        }
      : undefined;
  const share = $<HTMLDialogElement>('dialog[data-share]');
  if (share) void import('./share').then(({ startSharing }) => startSharing(share, toast));
  const remarks = $('[data-notes]');
  const notes = remarks ? import('./notes').then(({ startNotes }) => startNotes(remarks, toast)) : undefined;
  if (area)
    writing = Promise.all([import('./blocks/app'), notes]).then(([{ start }, list]) =>
      start(area, {
        touch,
        live,
        notes: list,
        toast,
        form: { drawPick, addRowAt, settled },
        pickMedia: (kind, many = false) => openPicker('media', kind, many),
        pickPosts: (kind, many = false) => openPicker('posts', kind, many),
      }),
    );
}

enhance(document);
const searchPanel = $('[data-seo-panel]');
if (searchPanel && desk) void import('./seo').then(({ startSeo }) => startSeo(searchPanel, desk, { toast, touch }));
addEventListener('pressa:leave', () => {
  dirty = false;
});

/** A permission for all content types covers the separate ones, so those are shown as granted and locked. */
document.querySelectorAll<HTMLElement>('[data-matrix]').forEach((matrix) => {
  const boxes = [...matrix.querySelectorAll<HTMLInputElement>('input')];
  const fixed = new Set(boxes.filter((box) => box.disabled));
  const chosen = new Map(boxes.map((box) => [box, box.checked]));
  const refresh = (): void => {
    for (const box of boxes) {
      const [action, type] = box.value.split('.');
      if (type === '*') continue;
      const all = boxes.find((item) => item.value === `${action}.*`)!.checked;
      box.checked = all || chosen.get(box)!;
      box.disabled = all || fixed.has(box);
    }
  };
  matrix.addEventListener('change', (event) => {
    const box = event.target as HTMLInputElement;
    chosen.set(box, box.checked);
    refresh();
  });
  refresh();
});

/** Long jobs move on without the person: their list is read again until everything is done. */
const jobs = document.querySelector<HTMLElement>('[data-jobs=busy]');
if (jobs) {
  const look = async (): Promise<void> => {
    const page = await fetch(location.href, { headers: { Accept: 'text/html' } })
      .then((response) => (response.ok ? response.text() : ''))
      .catch(() => '');
    const fresh = page ? readPage(page).querySelector<HTMLElement>('[data-jobs]') : null;
    // A finished job may leave the list, so its absence also means the end.
    if (page && fresh?.dataset.jobs !== 'busy') {
      location.replace(location.href);
      return;
    }
    if (fresh && !jobs.contains(document.activeElement)) fill(jobs, fresh.innerHTML);
    setTimeout(() => void look(), document.hidden ? 15_000 : 2500);
  };
  setTimeout(() => void look(), 1500);
}

/** Files chosen on the library screen go one by one, large ones in parts, with the progress in sight. */
const uploader = document.querySelector<HTMLFormElement>('form.uploader');
uploader?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const files = [...(uploader.querySelector<HTMLInputElement>('input[type=file]')!.files ?? [])];
  const button = uploader.querySelector('button')!;
  const bar = uploader.querySelector('progress')!;
  const word = uploader.querySelector<HTMLElement>('[role=status]')!;
  button.disabled = true;
  bar.hidden = false;
  const failed: string[] = [];
  for (const [index, file] of files.entries()) {
    word.textContent = `${index + 1} / ${files.length}: ${file.name}`;
    await sendFile(file, uploader.dataset.folder ?? '', (share) => {
      bar.value = (index + share) / files.length;
    }).catch((error: Error) => failed.push(`${file.name}: ${error.message}`));
  }
  if (!failed.length) {
    location.reload();
    return;
  }
  bar.hidden = true;
  button.disabled = false;
  word.textContent = failed.join(' ');
});
watchForms(toast);
