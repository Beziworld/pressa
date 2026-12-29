import { getHTMLFromFragment, type Editor } from '@tiptap/core';
import { Fragment, type Node as Block } from '@tiptap/pm/model';
import { checkAccess } from '@/core/seo/access';
import type { Check } from '@/core/seo/analysis';
import { describeCheck } from '../seo-texts';
import { t } from '../t';
import { h } from './dom';
import type { Menu } from './menu';

export interface Fault {
  pos: number;
  checks: Check[];
}
/** Blocks judged as a whole. The others are only a frame for what stands in them. */
const WHOLE = new Set(['image', 'gallery', 'table', 'video', 'embed', 'file', 'buttons']);
const LONGEST = 150;
/** What was found in a block, kept by the block itself: a changed block is another object, so nothing goes out of date. */
const judged = new WeakMap<Block, Check[]>();
function judge(node: Block, html: (node: Block) => string): Check[] {
  const known = judged.get(node);
  if (known) return known;
  // The level of a heading depends on the one before it, so it is judged with the whole text.
  const checks = checkAccess(html(node)).filter((check) => check.grade !== 'good' && check.id !== 'a11y-heading-skip');
  const words = node.type.name === 'paragraph' ? node.textContent.split(/\s+/).filter(Boolean).length : 0;
  if (words > LONGEST) checks.push({ id: 'paragraphs-long', grade: 'ok', values: { count: 1 } });
  judged.set(node, checks);
  return checks;
}
/** Everything worth a remark, block by block, in the order of the text. */
export function faultsOf(doc: Block, html: (node: Block) => string): Fault[] {
  const found: Fault[] = [];
  let before = 1;
  doc.descendants((node, pos) => {
    const whole = WHOLE.has(node.type.name);
    if (!whole && !node.isTextblock) return true;
    if (node.type.name === 'codeBlock') return false;
    const checks = [...judge(node, html)];
    if (node.type.name === 'heading') {
      const level = Number(node.attrs.level);
      if (level === 1) checks.unshift({ id: 'h1-in-text', grade: 'ok' });
      else if (level > before + 1)
        checks.unshift({
          id: 'a11y-heading-skip',
          grade: 'bad',
          values: { example: node.textContent.slice(0, 60) || `H${level}`, level, wanted: before + 1 },
        });
      before = level;
    }
    if (checks.length) found.push({ pos, checks });
    return false;
  });
  return found;
}

const SHOWN = 'pressa-faults';
const wanted = (): boolean => {
  try {
    return localStorage.getItem(SHOWN) !== '0';
  } catch {
    return true;
  }
};
/** Remarks on quality and access shown beside the blocks they are about. */
export function startFaults(
  editor: Editor,
  {
    stage,
    mount,
    menu: { openMenu, closeMenu },
    select,
    visual,
    refresh,
  }: { stage: HTMLElement; mount: HTMLElement; menu: Menu; select: (pos: number) => void; visual: () => boolean; refresh: () => void },
) {
  let on = wanted();
  let found: Fault[] = [];
  let timer = 0;
  let judgedDoc: Block | null = null;
  const layer = h('div', { className: 'ed-faults', role: 'group', 'aria-label': t('Uwagi do tekstu') });
  stage.append(layer);
  const html = (node: Block): string => getHTMLFromFragment(Fragment.from(node), editor.schema);

  const open = (button: Element, { pos, checks }: Fault): void =>
    openMenu(button, [
      h('ul', { className: 'ed-fault-list' }, ...checks.map((check) => h('li', { className: `is-${check.grade}` }, describeCheck(check)))),
      h(
        'button',
        {
          type: 'button',
          onclick: () => {
            closeMenu();
            select(pos);
          },
        },
        t('Przejdź do bloku'),
      ),
    ]);
  /** Puts the marks beside their blocks. Blocks of a hidden editor have no place, so they get no mark. */
  function place(): void {
    layer.hidden = !on || !visual() || mount.hidden;
    if (layer.hidden) return;
    const base = stage.getBoundingClientRect();
    found.forEach(({ pos }, index) => {
      const mark = layer.children[index] as HTMLElement | undefined;
      const dom = editor.view.nodeDOM(pos);
      const box = dom instanceof HTMLElement ? dom.getBoundingClientRect() : null;
      if (!mark) return;
      mark.hidden = !box?.height;
      if (!box) return;
      mark.style.top = `${box.top - base.top}px`;
      // On a phone there is no margin before the text, so the mark stands after it and covers no letters.
      const before = box.left - base.left - 34;
      mark.style.left = `${before >= 2 ? before : base.width - 26}px`;
    });
  }
  function look(): void {
    if (editor.isDestroyed || !on) return;
    judgedDoc = editor.state.doc;
    found = faultsOf(judgedDoc, html);
    // A mark in use keeps the focus as long as there is something to say in its place.
    const used = [...layer.children].indexOf(document.activeElement as Element);
    layer.replaceChildren(
      ...found.map((fault) => {
        const words = fault.checks.map(describeCheck).join(' ');
        const mark = h(
          'button',
          {
            type: 'button',
            className: `ed-fault${fault.checks.some((check) => check.grade === 'bad') ? ' is-bad' : ''}`,
            'aria-label': t('Uwaga: {text}', { text: words }),
            'aria-expanded': 'false',
            onclick: () => open(mark, fault),
          },
          fault.checks.length > 1 ? String(fault.checks.length) : '!',
        );
        return mark;
      }),
    );
    if (used >= 0) (layer.children[Math.min(used, layer.children.length - 1)] as HTMLElement | undefined)?.focus();
    refresh();
  }
  new ResizeObserver(place).observe(mount);
  look();
  return {
    /** Keeps the marks in place and looks at the text again a moment after it has changed. */
    renew(): void {
      if (editor.state.doc !== judgedDoc && on) {
        clearTimeout(timer);
        timer = window.setTimeout(look, 700);
      }
      place();
    },
    /** The switch with the number of remarks, for the line under the text. */
    button: (): HTMLElement =>
      h(
        'button',
        {
          type: 'button',
          className: 'ed-faults-switch',
          'aria-pressed': String(on),
          'data-tip': on ? t('Ukryj uwagi przy tekście') : t('Pokaż uwagi przy tekście'),
          onclick: () => {
            on = !on;
            try {
              localStorage.setItem(SHOWN, on ? '1' : '0');
            } catch {
              // Without this memory the marks are shown again next time.
            }
            if (on) look();
            else {
              found = [];
              layer.replaceChildren();
              refresh();
            }
            document.querySelector<HTMLElement>('.ed-faults-switch')?.focus();
          },
        },
        on ? t('Uwagi: {count}', { count: found.length }) : t('Uwagi ukryte'),
      ),
  };
}
