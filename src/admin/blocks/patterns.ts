import { fill } from '../trusted.ts';
import { getHTMLFromFragment, type Editor } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { at } from '../base';
import { t } from '../t';
import { $, h } from './dom';
import type { Menu } from './menu';
import type { Tools } from './setup';
import { tidy } from './tidy';
import { current, type Unit } from './units';

interface Pattern {
  id: number;
  label: string;
  html: string;
}
interface Ready {
  sections: { id: string; label: string; group: string; html: string }[];
  pages: { id: string; label: string; about: string; sections: string[] }[];
}

/** Language of the entry, which decides about the version of a pattern. */
const language = (): string => document.querySelector<HTMLSelectElement>('#language')?.value ?? '';
/** A small picture of what a piece of HTML looks like. */
export function sampleOf(html: string): HTMLElement {
  const sample = h('div', { className: 'canvas-sample entry-content', inert: true });
  sample.style.cssText = $('.canvas').style.cssText;
  sample.style.maxWidth = '';
  fill(sample, html.replace(/<div class="block-dynamic[^>]*><\/div>/g, '<div class="block-spacer"></div>'));
  return h('span', { className: 'ed-pattern-view' }, sample);
}

/** Saved patterns and the library of ready sections and pages. */
export function startPatterns(
  editor: Editor,
  {
    tools,
    insert,
    menu: { openMenu, closeMenu },
    saved,
  }: { tools: Pick<Tools, 'toast'>; insert: (html: string) => void; menu: Menu; saved: () => void },
) {
  const shared = (id: number): string => `<div class="block-dynamic" data-block="pattern" data-attrs="{&quot;id&quot;:${id}}"></div>`;
  /** Null when the list could not be read, which is not the same as an empty library. */
  const loadPatterns = async (query: Record<string, string> = {}): Promise<{ items: Pattern[]; pages: number } | null> => {
    const code = language();
    try {
      const response = await fetch(at(`/admin/api/patterns?${new URLSearchParams({ ...query, ...(code ? { language: code } : {}) })}`));
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  };
  function ownPatterns(): HTMLElement {
    const list = h('div', {});
    const input = h('input', { type: 'search', placeholder: t('Szukaj wzoru'), 'aria-label': t('Szukaj wzoru'), hidden: true });
    const box = h('div', {}, h('h3', {}, t('Własne')), input, list);
    let turn = 0;
    const load = async (page = 1): Promise<void> => {
      const now = ++turn;
      const found = await loadPatterns({ q: input.value, page: String(page) });
      if (now !== turn) return;
      if (!found) return list.replaceChildren(h('p', { className: 'muted' }, t('Nie udało się wczytać wzorów.')));
      if (page === 1) list.replaceChildren();
      list.querySelector('[data-next]')?.remove();
      list.append(
        ...found.items.map(ownPattern),
        ...(page < found.pages
          ? [h('button', { type: 'button', 'data-next': '', onclick: () => void load(page + 1) }, t('Pokaż więcej'))]
          : []),
      );
      if (!list.children.length)
        list.append(
          h(
            'p',
            { className: 'muted' },
            input.value ? t('Nic nie znaleziono.') : t('Własny wzór zapiszesz z menu bloku: „Zapisz jako wzór”.'),
          ),
        );
      input.hidden = !input.value && found.pages < 2;
    };
    let timer = 0;
    input.oninput = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => void load(), 250);
    };
    void load();
    return box;
  }
  let shelves: Promise<Ready | null> | undefined;
  /** Ready sections and pages. Only one group is drawn at a time, because a hundred small pages would slow the panel down. */
  let shelf = '';
  function library(): HTMLElement {
    const box = h('div', { className: 'ed-library' }, h('p', { className: 'muted' }, t('Wczytuję…')));
    shelves ??= fetch(at('/admin/api/library'))
      .then((response): Promise<Ready | null> | null => (response.ok ? response.json() : null))
      .catch(() => null);
    void shelves.then((data) => {
      if (!data) {
        shelves = undefined;
        box.replaceChildren(h('p', { className: 'muted' }, t('Nie udało się wczytać wzorów.')));
        return;
      }
      const byId = new Map(data.sections.map((item) => [item.id, item]));
      const groups = [...new Set(data.sections.map((item) => item.group))];
      const search = h('input', {
        type: 'search',
        placeholder: t('Szukaj wśród {count} sekcji', { count: data.sections.length }),
        'aria-label': t('Szukaj sekcji'),
      });
      const choose = h(
        'select',
        { 'aria-label': t('Rodzaj') },
        h('option', { value: '', selected: !shelf }, t('Całe strony')),
        ...groups.map((name) => h('option', { value: name, selected: shelf === name }, name)),
      );
      const list = h('div', {});
      const one = (label: string, html: string, about = ''): HTMLElement =>
        h(
          'button',
          { type: 'button', className: 'ed-pattern', onclick: () => insert(html) },
          sampleOf(html),
          h('span', {}, label),
          ...(about ? [h('small', {}, about)] : []),
        );
      const draw = (): void => {
        const words = search.value.trim().toLowerCase();
        shelf = choose.value;
        choose.hidden = !!words;
        const sections = words
          ? data.sections.filter((item) => `${item.label} ${item.group}`.toLowerCase().includes(words)).slice(0, 20)
          : data.sections.filter((item) => item.group === shelf);
        const pages = words
          ? data.pages.filter((item) => `${item.label} ${item.about}`.toLowerCase().includes(words))
          : shelf
            ? []
            : data.pages;
        list.replaceChildren(
          ...pages.map((item) => one(item.label, item.sections.flatMap((id) => byId.get(id)?.html ?? []).join(''), item.about)),
          ...sections.map((item) => one(words ? `${item.group}: ${item.label}` : item.label, item.html)),
          ...(pages.length + sections.length ? [] : [h('p', { className: 'muted' }, t('Nic nie znaleziono.'))]),
        );
      };
      search.oninput = choose.onchange = draw;
      draw();
      box.replaceChildren(h('h3', {}, t('Gotowe sekcje i strony')), search, choose, list);
    });
    return box;
  }
  /** A saved pattern goes in as a copy with a life of its own, or as a place that always shows the pattern. */
  const ownPattern = ({ id, label, html }: Pattern): HTMLElement =>
    h(
      'div',
      { className: 'ed-pattern' },
      sampleOf(html),
      label,
      h(
        'span',
        { className: 'inline' },
        h('button', { type: 'button', onclick: () => insert(html.replace(/\sdata-slot="[^"]*"/g, '')) }, t('Wstaw kopię')),
        h(
          'button',
          { type: 'button', 'data-tip': t('Zmiana wzoru zmieni też to miejsce'), onclick: () => insert(shared(id)) },
          t('Wstaw wspólny'),
        ),
      ),
    );
  /** Asks for a name and saves the chosen block. The block itself stays as it is. */
  function savePattern(button: Element): void {
    const unit = current(editor.state);
    if (!unit) return;
    const input = h('input', { type: 'text', maxlength: 200, placeholder: t('Nazwa wzoru'), 'aria-label': t('Nazwa wzoru') });
    const save = async (): Promise<void> => {
      if (!input.value.trim()) return input.focus();
      const body = new FormData();
      body.set('title', input.value);
      body.set('html', tidy(getHTMLFromFragment(Fragment.from(unit.node), editor.schema)));
      const response = await fetch(at('/admin/api/pattern'), { method: 'POST', body }).catch(() => null);
      const data = await response?.json().catch(() => null);
      closeMenu();
      if (!response?.ok) return tools.toast(data?.error ?? t('Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.'));
      tools.toast(data.ready ? t('Wzór jest w bibliotece, w zakładce Wzory.') : t('Wzór czeka na zatwierdzenie.'), true);
      saved();
    };
    input.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void save();
      }
    };
    openMenu(button, [
      h(
        'div',
        { className: 'ed-link' },
        input,
        h('button', { type: 'button', className: 'primary', onclick: () => void save() }, t('Zapisz wzór')),
      ),
    ]);
    input.focus();
  }
  /** Turns a place that shows a pattern into ordinary blocks. */
  async function detachPattern(unit: Unit): Promise<void> {
    const { id, words } = unit.node.attrs.data ?? {};
    const body = new FormData();
    body.set('id', String(Number(id) || 0));
    body.set('words', JSON.stringify(words ?? []));
    body.set('language', language());
    const response = await fetch(at('/admin/api/pattern-text'), { method: 'POST', body }).catch(() => null);
    const found = await response?.json().catch(() => null);
    if (!response?.ok || typeof found?.html !== 'string') return tools.toast(found?.error ?? t('Tego wzoru nie ma w bibliotece.'));
    const now = editor.state.doc.nodeAt(unit.pos);
    if (now?.eq(unit.node))
      editor
        .chain()
        .focus()
        .insertContentAt({ from: unit.pos, to: unit.pos + now.nodeSize }, found.html)
        .run();
  }
  return { ownPatterns, library, save: savePattern, detach: detachPattern };
}
