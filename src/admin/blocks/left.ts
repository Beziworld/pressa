import type { Editor } from '@tiptap/core';
import type { Node as Block } from '@tiptap/pm/model';
import { t } from '../t';
import type { Actions } from './actions';
import { startBin } from './bin';
import { CATEGORIES } from './catalog';
import { $, h } from './dom';
import { BLOCKS } from './nodes';
import { sampleOf, type startPatterns } from './patterns';
import type { Tools } from './setup';
import { headingsOf } from './sheet';
import { matches, type Stock } from './stock';
import { startStyle } from './style-panel';
import { CLOSED, current } from './units';

export type LeftMode = 'add' | 'patterns' | 'outline' | 'bin' | 'style' | null;
export type Left = ReturnType<typeof startLeft>;
/** The left panel: blocks to put in, patterns, the outline, removed blocks and hints about style. */
export function startLeft(
  editor: Editor,
  {
    tools,
    stock: { infos, about },
    actions: { insert, select },
    patterns: { ownPatterns, library },
    language,
    resting,
    paged,
  }: {
    tools: Pick<Tools, 'toast'>;
    stock: Stock;
    actions: Actions;
    patterns: ReturnType<typeof startPatterns>;
    language: () => string;
    /** Whether the visual editor rests while the text is written by hand. */
    resting: () => boolean;
    /** Whether the text is shown as sheets of paper. */
    paged: () => boolean;
  },
) {
  const left = $('.ed-left');
  let mode: LeftMode = null;
  const style = startStyle(editor, { language, toast: tools.toast });
  const bin = startBin(editor, $('.ed').dataset.user ?? '', location.pathname, () => {
    if (mode === 'bin') drawLeft();
  });
  function openLeft(next: typeof mode): void {
    if (resting()) return;
    mode = mode === next ? null : next;
    left.hidden = !mode;
    for (const button of document.querySelectorAll<HTMLElement>('[data-left]'))
      button.setAttribute('aria-pressed', String(button.dataset.left === mode || (button.dataset.left === 'add' && mode === 'patterns')));
    drawLeft();
    if (mode === 'add') left.querySelector('input')?.focus();
  }
  function drawLeft(): void {
    if (!mode) return;
    if (mode === 'style') return style.draw(left);
    if (mode === 'bin') {
      const items = bin.all();
      left.replaceChildren(
        h('h2', {}, t('Usunięte bloki')),
        h('p', { className: 'muted' }, t('Bloki usunięte przez Ciebie w tej przeglądarce. Znikną po 7 dniach.')),
        ...items.map((item) =>
          h(
            'div',
            { className: 'ed-pattern' },
            sampleOf(item.html),
            item.text.slice(0, 80) || t('Blok bez tekstu'),
            h(
              'small',
              { className: 'muted' },
              new Date(item.at).toLocaleString(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' }),
            ),
            h(
              'button',
              {
                type: 'button',
                onclick: () => {
                  const found = bin.take(item.id);
                  if (found) insert(found.html);
                },
              },
              t('Wstaw z powrotem'),
            ),
          ),
        ),
        ...(items.length
          ? [h('button', { type: 'button', className: 'plain danger', onclick: () => bin.clear() }, t('Opróżnij'))]
          : [h('p', { className: 'muted' }, t('Nic tu nie ma.'))]),
      );
      return;
    }
    if (mode === 'outline' && paged()) {
      const list = headingsOf(editor);
      const active = list.filter((item) => item.pos <= editor.state.selection.from).at(-1)?.pos;
      const least = Math.min(...list.map((item) => item.level));
      left.replaceChildren(
        h('h2', {}, t('Konspekt')),
        list.length
          ? h(
              'ul',
              { className: 'ed-tree' },
              ...list.map((item) =>
                h(
                  'li',
                  {},
                  h(
                    'button',
                    {
                      type: 'button',
                      style: `padding-left:${10 + (item.level - least) * 16}px`,
                      'aria-current': item.pos === active ? 'true' : undefined,
                      onclick: () => {
                        (editor.view.nodeDOM(item.pos) as HTMLElement | null)?.scrollIntoView({ block: 'start' });
                        editor.commands.setTextSelection(item.pos + 1);
                        editor.view.focus();
                      },
                    },
                    h('span', {}, item.text),
                  ),
                ),
              ),
            )
          : h('p', { className: 'muted' }, t('Dodaj nagłówki, a tutaj pojawi się spis rozdziałów.')),
      );
      return;
    }
    if (mode === 'outline') {
      const items: HTMLElement[] = [];
      const active = current(editor.state)?.pos;
      const walk = (parent: Block, start: number, depth: number): void =>
        parent.forEach((node, offset) => {
          const pos = start + offset;
          if (!BLOCKS.includes(node.type.name)) return walk(node, pos + 1, depth);
          const label = node.textContent.slice(0, 44);
          items.push(
            h(
              'li',
              {},
              h(
                'button',
                {
                  type: 'button',
                  icon: about(node).icon,
                  style: `padding-left:${10 + depth * 16}px`,
                  'aria-current': pos === active ? 'true' : undefined,
                  onclick: () => select(pos),
                },
                h('span', {}, label && !['columns', 'group', 'cover', 'buttons'].includes(node.type.name) ? label : about(node).label),
              ),
            ),
          );
          if (!CLOSED.has(node.type.name) && !node.isTextblock) walk(node, pos + 1, depth + 1);
        });
      walk(editor.state.doc, 0, 0);
      const words = editor.storage.characterCount.words();
      left.replaceChildren(
        h('h2', {}, t('Struktura')),
        h(
          'p',
          { className: 'muted' },
          t('Słowa: {words}. Czytanie: około {minutes} min.', { words, minutes: Math.max(1, Math.round(words / 200)) }),
        ),
        h('ul', { className: 'ed-tree' }, ...items),
      );
      return;
    }
    const tabs = h(
      'div',
      { className: 'ed-tabs', role: 'group', 'aria-label': t('Biblioteka') },
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(mode === 'add'),
          onclick: () => {
            mode = 'add';
            drawLeft();
          },
        },
        t('Bloki'),
      ),
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(mode === 'patterns'),
          onclick: () => {
            mode = 'patterns';
            drawLeft();
          },
        },
        t('Wzory'),
      ),
    );
    if (mode === 'patterns') {
      left.replaceChildren(tabs, ownPatterns(), library());
      return;
    }
    const list = h('div', {});
    const search = h('input', { type: 'search', placeholder: t('Szukaj bloku'), 'aria-label': t('Szukaj bloku') });
    const draw = (): void =>
      list.replaceChildren(
        ...Object.entries(CATEGORIES).flatMap(([category, title]) => {
          const found = infos.filter((info) => info.category === category && matches(info, search.value));
          return found.length
            ? [
                h('h3', {}, title),
                h(
                  'div',
                  { className: 'ed-grid' },
                  ...found.map((info) =>
                    h('button', { type: 'button', icon: info.icon, onclick: () => insert(info.html) }, h('span', {}, info.label)),
                  ),
                ),
              ]
            : [];
        }),
        ...(infos.some((info) => matches(info, search.value)) ? [] : [h('p', { className: 'muted' }, t('Nie ma takiego bloku.'))]),
      );
    search.oninput = draw;
    search.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const info = infos.find((item) => matches(item, search.value));
        if (info) insert(info.html);
      }
    };
    draw();
    left.replaceChildren(tabs, search, list);
  }
  return {
    left,
    openLeft,
    /** Draws the panel again when it shows this. */
    renew: (shown: LeftMode): void => {
      if (mode === shown) drawLeft();
    },
    mode: () => mode,
  };
}
